define(['views/list', 'pr-core:project-context'], (ListView, context) => {
    return class extends ListView {
        setupSearchPanel() {
            this.projectUserId = this.getUser().id;
            this.projectStorageKey = 'prCore.projectContext.' + this.projectUserId;
            this.listenTo(this.collection, 'reset sync error', () => {
                queueMicrotask(() => this.syncProjectSelection());
            });

            // Resolve the context before the search view reads it or the list fetches its first page.
            this.wait(this.initializeProjectContext().then(() => {
                if (!this.options?.mediator?.abort) {
                    return this.createSearchView();
                }
            }));
        }

        async createSearchView() {
            const search = await super.createSearchView();
            this.listenTo(search, 'update-ui reset', () => {
                queueMicrotask(() => this.syncProjectSelection());
            });
            return search;
        }

        async initializeProjectContext() {
            const params = {select: 'id,name,assignedUserId', maxSize: 100, orderBy: 'modifiedAt', order: 'desc'};
            const status = 'cLarkpWcBP5v';
            if (this.getMetadata().get(['entityDefs', 'CPrProject', 'fields', status])) {
                params.where = [{type: 'in', attribute: status, value: ['筹备中', '进行中']}];
            }

            let result;
            try {
                result = await Espo.Ajax.getRequest('CPrProject', params);
            } catch {
                // Project lookup can fail independently of access to the media pool.
                this.projects = [];
                if (this.readProjectContext() === 'myProjects' && context.getContext(this.searchManager.get()) === 'all') {
                    this.setProjectFilters('myProjects');
                }
                return;
            }

            this.projects = context.sortProjects(result.list ?? [], this.projectUserId);
            const initial = context.resolveContext(
                this.searchManager.get(), this.readProjectContext(), this.projects, this.projectUserId,
            );
            if (initial.apply) {
                this.setProjectFilters(initial.key);
            }
        }

        readProjectContext() {
            try {
                return localStorage.getItem(this.projectStorageKey);
            } catch {
                return null;
            }
        }

        setProjectFilters(key, persist = false) {
            const data = context.applyContext(this.searchManager.get(), key, this.projects);
            if (!data) {
                return false;
            }

            // A saved search preset can reintroduce the project filter when the search view reloads.
            this.searchManager.clearPreset();
            if (persist) {
                // Keep the switcher preference separate from Espo's stored search.
                this.searchManager.set(context.applyContext(this.searchManager.get(), 'all', this.projects));
            }
            this.searchManager.setAdvanced(data.advanced);
            this.searchManager.setBool(data.bool);
            this.collection.where = this.searchManager.getWhere();
            this.collection.offset = 0;
            return true;
        }

        async switchProject(key) {
            if (this.switchingProject || !this.setProjectFilters(key, true)) {
                return;
            }

            try {
                localStorage.setItem(this.projectStorageKey, key);
            } catch {
                // The filters remain usable when browser storage is unavailable.
            }

            this.switchingProject = true;
            this.syncProjectSelection();
            const search = this.getView('search');
            this.collection.abortLastFetch();
            this.collection.reset();

            try {
                const refreshSearch = async () => {
                    if (search) {
                        this.stopListening(search);
                        this.clearView('search');
                        const replacement = await this.createSearchView();
                        await replacement.render();
                    }
                };
                await Promise.all([refreshSearch(), this.collection.fetch()]);
            } catch {
                // Espo handles request errors. Release the controls so the user can retry.
            } finally {
                this.switchingProject = false;
                this.syncProjectSelection();
            }
        }

        afterRender() {
            super.afterRender();
            if (!this.projects) {
                return;
            }

            const anchor = this.element.querySelector('.search-container');
            if (!anchor) {
                return;
            }

            this.projectBar?.remove();
            const bar = document.createElement('div');
            this.projectBar = bar;
            bar.className = 'pr-project-switcher';
            bar.setAttribute('role', 'group');
            bar.setAttribute('aria-label', this.projectLabel('label'));

            const addPill = (key, label, owned = false) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-default btn-sm pr-project-switcher-pill';
                button.dataset.context = key;
                button.textContent = label;
                if (owned) {
                    const badge = document.createElement('span');
                    badge.className = 'pr-project-switcher-mine';
                    badge.textContent = this.projectLabel('mine');
                    button.append(badge);
                }
                button.addEventListener('click', () => this.switchProject(key));
                bar.append(button);
            };

            addPill('all', this.projectLabel('all'));
            addPill('myProjects', this.projectLabel('myProjects'));
            for (const project of this.projects.slice(0, 6)) {
                addPill(context.projectKey(project.id), project.name, project.assignedUserId === this.projectUserId);
            }

            const select = document.createElement('select');
            this.projectSelect = select;
            select.className = 'form-control input-sm pr-project-switcher-more';
            select.setAttribute('aria-label', this.projectLabel('more'));
            this.addProjectOption(this.projectLabel('more'), '');
            for (const project of this.projects.slice(6)) {
                const suffix = project.assignedUserId === this.projectUserId ? ' · ' + this.projectLabel('mine') : '';
                this.addProjectOption(project.name + suffix, context.projectKey(project.id));
            }
            select.addEventListener('change', () => {
                if (select.value) {
                    this.switchProject(select.value);
                }
            });
            bar.append(select);
            anchor.before(bar);
            this.syncProjectSelection();
        }

        projectLabel(key) {
            return this.translate(key, 'projectSwitcher', 'CPrProjectMedia');
        }

        addProjectOption(label, key) {
            const option = document.createElement('option');
            option.textContent = label;
            option.value = key;
            this.projectSelect.add(option);
            return option;
        }

        syncProjectSelection() {
            if (!this.projectBar) {
                return;
            }

            const data = this.searchManager.get();
            const key = context.getContext(data);
            let hasPill = false;
            for (const button of this.projectBar.querySelectorAll('button')) {
                const active = button.dataset.context === key;
                hasPill ||= active;
                button.classList.toggle('active', active);
                button.classList.toggle('btn-primary', active);
                button.classList.toggle('btn-default', !active);
                button.setAttribute('aria-pressed', String(active));
                button.disabled = Boolean(this.switchingProject);
            }

            const select = this.projectSelect;
            select.querySelector('[data-current-project]')?.remove();
            if (!hasPill && key?.startsWith('project:') && !this.projects.some(p => context.projectKey(p.id) === key)) {
                const filter = data.advanced.prProject;
                const option = this.addProjectOption(filter.data?.nameValue ?? filter.value ?? key.slice(8), key);
                option.dataset.currentProject = '';
            }

            select.hidden = select.options.length === 1;
            select.value = hasPill || !key ? '' : key;
            select.classList.toggle('active', Boolean(select.value));
            select.disabled = Boolean(this.switchingProject);
        }
    };
});
