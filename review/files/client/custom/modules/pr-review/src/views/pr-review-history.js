define(['views/modal'], Modal => {
    return class extends Modal {
        headerText = '甲方审核记录';
        buttonList = [{name: 'cancel', label: 'Close'}];

        templateContent = `
            {{#each rounds}}
                <div class="panel panel-default">
                    <div class="panel-heading">提交于 {{submittedAt}}</div>
                    <div class="panel-body">
                        {{#each events}}
                            <p><strong>{{label}}</strong>{{#if actor}} · {{actor}}{{/if}} · {{at}}</p>
                            {{#if reason}}<p class="text-break">{{reason}}</p>{{/if}}
                        {{else}}
                            <p>等待甲方给出结论。</p>
                        {{/each}}
                    </div>
                </div>
            {{else}}
                <p>这条媒体记录还没有正式送审。</p>
            {{/each}}
        `;

        data() {
            const labels = {needs_info: '需补充资料', pending: '待定', approved: '通过', rejected: '不通过'};
            const date = timestamp => this.getDateTime().toDisplay(timestamp);
            return {
                rounds: this.options.history.map(round => ({
                    submittedAt: date(round.submittedAt),
                    events: round.events.map(event => ({
                        ...event, at: date(event.at), label: labels[event.decision],
                    })),
                })),
            };
        }
    };
});
