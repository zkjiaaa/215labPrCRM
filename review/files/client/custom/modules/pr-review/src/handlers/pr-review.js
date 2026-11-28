define(['action-handler'], ActionHandler => {
    return class extends ActionHandler {
        manageLink() {
            this.view.createView('prReview', 'pr-review:views/pr-review-link', {
                projectId: this.view.model.id,
            }, view => view.render());
        }

        submitForReview() {
            this.view.confirm(
                '确认已和对方达成初步邀约并告知需要审核？保存后，甲方将看到当前的送审资料。',
                async () => {
                    await Espo.Ajax.postRequest('PrReview/media/' + this.view.model.id, {action: 'submit'});
                    await this.view.model.fetch();
                    Espo.Ui.success('已提交甲方审核');
                },
            );
        }

        massSubmitForReview() {
            if (this.view.allResultIsChecked) {
                Espo.Ui.warning('请逐页勾选需要送审的媒体记录（单次最多 200 条），避免误将全量筛选结果送审。');
                return;
            }
            const ids = Array.isArray(this.view.checkedList) ? [...this.view.checkedList] : [];
            if (!ids.length) {
                Espo.Ui.warning('请先勾选需要提交甲方审核的媒体记录。');
                return;
            }
            return this.view.confirm(
                `确认批量将已勾选的 ${ids.length} 条媒体记录提交甲方审核？不符合送审条件的记录将自动跳过并给出明细。`,
                async () => {
                    Espo.Ui.notify('正在批量提交甲方审核…');
                    const result = await Espo.Ajax.postRequest('PrReview/media/batch', {
                        action: 'batchSubmit',
                        ids,
                    });
                    Espo.Ui.notify(false);
                    if (typeof this.view.uncheckAll === 'function') this.view.uncheckAll();
                    await this.view.collection.fetch();

                    const submittedCount = (result.submitted || []).length;
                    const skipped = result.skipped || [];
                    if (!skipped.length) {
                        Espo.Ui.success(`已成功批量提交 ${submittedCount} 条媒体至甲方审核`);
                        return;
                    }
                    const summary = `成功提交 ${submittedCount} 条，跳过 ${skipped.length} 条：`;
                    const lines = skipped.map(item => `• ${item.name}：${item.reason}`).join('\n');
                    this.view.createView('prReviewBatchResult', 'views/modal', {
                        headerText: '批量送审结果',
                        buttonList: [{name: 'cancel', label: 'Close'}],
                        templateContent: '<p><strong>{{summary}}</strong></p><pre style="white-space:pre-wrap;max-height:320px;overflow:auto;">{{lines}}</pre>',
                        data: () => ({summary, lines}),
                    }, view => view.render());
                },
            );
        }

        async reviewHistory() {
            const history = await Espo.Ajax.postRequest('PrReview/media/' + this.view.model.id, {action: 'history'});
            this.view.createView('prReviewHistory', 'pr-review:views/pr-review-history', {history}, view => view.render());
        }
    };
});
