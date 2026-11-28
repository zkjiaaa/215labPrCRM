define([], () => {
    const projectKey = id => 'project:' + id;

    function getContext({advanced, bool}) {
        const filter = advanced?.prProject;
        if (filter) {
            const id = filter.data?.idValue ?? filter.value;
            // Other project operators still count as explicit filters.
            return filter.type === 'equals' && typeof id === 'string' && id ? projectKey(id) : null;
        }

        return bool?.onlyMyProjects ? 'myProjects' : 'all';
    }

    function resolveContext(data, saved, projects, userId) {
        const current = getContext(data);
        if (current !== 'all') {
            return {key: current, apply: false};
        }

        if (saved === 'all' || saved === 'myProjects' || projects.some(p => projectKey(p.id) === saved)) {
            return {key: saved, apply: saved !== 'all'};
        }

        const owned = projects.filter(project => project.assignedUserId === userId);
        if (owned.length === 0) {
            return {key: 'all', apply: false};
        }

        return {key: owned.length === 1 ? projectKey(owned[0].id) : 'myProjects', apply: true};
    }

    function applyContext(data, key, projects) {
        const project = projects.find(item => projectKey(item.id) === key);
        if (!project && key !== 'all' && key !== 'myProjects') {
            return null;
        }

        const advanced = {...data.advanced};
        const bool = {...data.bool};
        delete advanced.prProject;
        delete bool.onlyMyProjects;

        if (project) {
            advanced.prProject = {
                type: 'equals',
                attribute: 'prProjectId',
                value: project.id,
                data: {type: 'is', idValue: project.id, nameValue: project.name},
            };
        } else if (key === 'myProjects') {
            bool.onlyMyProjects = true;
        }

        return {...data, advanced, bool};
    }

    function sortProjects(projects, userId) {
        return [...projects].sort((a, b) =>
            Number(b.assignedUserId === userId) - Number(a.assignedUserId === userId));
    }

    return {projectKey, getContext, resolveContext, applyContext, sortProjects};
});
