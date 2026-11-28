define(['views/modal'], Modal => {
    return class extends Modal {
        headerText = '甲方审核与仓库链接';

        templateContent = `
            {{#if link}}
                <div class="margin-bottom">
                    <label><strong>甲方项目门户链接</strong>（审核媒体 · 合作与寄样进度 · 已上线报道）</label>
                    <p class="text-muted small">收到链接的甲方可审核待审媒体、查看与更新寄样进度，并只读查看已上线报道。{{#if pendingCount}}当前有 <strong>{{pendingCount}}</strong> 家待审核。{{/if}}</p>
                    {{#if local}}<p class="text-warning small">当前地址只供本机测试。</p>{{/if}}
                    <input type="text" class="form-control review-url" aria-label="甲方项目门户链接" value="{{link}}" readonly>
                    <p class="margin-top">
                        <a href="{{link}}" target="_blank" rel="noopener noreferrer">打开甲方项目门户 ↗</a>
                    </p>
                </div>
                {{#if shippingLink}}
                    <hr>
                    <div>
                        <label><strong>仓库寄样专用链接</strong>（仅限物流权限 · 隔离审批与报价）</label>
                        <p class="text-muted small">独立签名链接，仅展示收件信息与运单填写，不可审核媒体，也不可查看媒体报价或预算。{{#if pendingShipCount}}当前有 <strong>{{pendingShipCount}}</strong> 家待寄样。{{/if}}</p>
                        <input type="text" class="form-control review-shipping-url" aria-label="仓库寄样专用链接" value="{{shippingLink}}" readonly>
                        <p class="margin-top">
                            <a href="{{shippingLink}}" target="_blank" rel="noopener noreferrer">打开仓库寄样工作台 ↗</a>
                        </p>
                    </div>
                {{/if}}
            {{else}}
                <p>为本项目生成甲方项目门户链接与仓库寄样专用链接，再按角色分别分享。</p>
            {{/if}}
        `;

        setup() {
            this.wait(this.request('read'));
        }

        data() {
            const url = new URL(this.baseUrl || window.location.href);
            url.search = '?entryPoint=prReview';
            url.hash = this.key || '';
            const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
            const link = this.key ? url.href : null;

            let shippingLink = null;
            if (this.shippingKey) {
                const shipUrl = new URL(this.baseUrl || window.location.href);
                shipUrl.search = '?entryPoint=prReview&tab=cooperation&filter=pending_ship';
                shipUrl.hash = this.shippingKey;
                shippingLink = shipUrl.href;
            }

            return {
                link,
                shippingLink,
                local,
                pendingCount: this.pendingCount || 0,
                pendingShipCount: this.pendingShipCount || 0,
            };
        }

        async request(action) {
            const response = await Espo.Ajax.postRequest('PrReview/project/' + this.options.projectId, {action});
            this.key = response.key || null;
            this.shippingKey = response.shippingKey || null;
            this.baseUrl = response.baseUrl;
            this.projectName = response.projectName || '';
            this.pendingCount = response.pendingCount || 0;
            this.pendingShipCount = response.pendingShipCount || 0;
            this.buttonList = [
                ...(this.key ? [
                    {name: 'copy', label: '复制甲方链接', style: 'primary'},
                    {name: 'copyClientMessage', label: '复制发甲方话术'},
                    ...(this.shippingKey ? [
                        {name: 'copyShipping', label: '复制仓库专用链接'},
                        {name: 'copyWarehouseMessage', label: '复制发仓库话术'},
                    ] : []),
                    {name: 'rotate', label: '更换链接'},
                    {name: 'revoke', label: '停用链接'},
                ] : [
                    {name: 'rotate', label: '生成链接', style: 'primary'},
                ]),
                {name: 'cancel', label: 'Close'},
            ];
        }

        buildClientMessage() {
            const {link} = this.data();
            const title = this.projectName ? `【${this.projectName}】` : '';
            if (this.pendingCount > 0) {
                return `${title}您好，本批有 ${this.pendingCount} 家待审核媒体已送审，请点击下方项目门户查看并拍板：\n${link}`;
            }
            return `${title}您好，以下为本项目协作门户链接，可随时查看审核记录、寄样进度与已上线报道：\n${link}`;
        }

        buildWarehouseMessage() {
            const {shippingLink} = this.data();
            const title = this.projectName ? `【${this.projectName}】` : '';
            const countText = this.pendingShipCount > 0 ? `当前有 ${this.pendingShipCount} 家媒体待寄样，` : '';
            return `${title}仓库同事您好，${countText}请通过以下寄样专用链接查看收件地址并回填运单号（支持紧凑列表回车连填）：\n${shippingLink}`;
        }

        actionCopy() {
            return this.copyUrl('.review-url', '甲方链接已复制');
        }

        actionCopyShipping() {
            return this.copyUrl('.review-shipping-url', '仓库专用链接已复制');
        }

        actionCopyClientMessage() {
            return this.copyPlainText(this.buildClientMessage(), '已复制发给甲方的话术');
        }

        actionCopyWarehouseMessage() {
            return this.copyPlainText(this.buildWarehouseMessage(), '已复制发给仓库的话术');
        }

        async copyPlainText(text, successLabel) {
            try {
                await navigator.clipboard.writeText(text);
                Espo.Ui.success(successLabel);
            } catch {
                Espo.Ui.notify(text);
            }
        }

        async copyUrl(selector, successLabel = '链接已复制') {
            const input = this.element.querySelector(selector);
            if (input.type === 'text') input.select();
            try {
                await navigator.clipboard.writeText(input.value);
                Espo.Ui.success(successLabel);
            } catch {
                input.type = 'text';
                input.focus();
                input.select();
                Espo.Ui.notify('请复制选中的链接。');
            }
        }

        async actionRotate() {
            const rotate = async () => {
                await this.request('rotate');
                await this.reRender();
            };
            if (this.key) {
                this.confirm('更换后原甲方链接与仓库专用链接将同时立即失效。继续更换？', rotate);
                return;
            }
            await rotate();
        }

        actionRevoke() {
            this.confirm('停用后，甲方与仓库均需要新生成的链接才能访问。继续停用？', async () => {
                await this.request('revoke');
                await this.reRender();
            });
        }
    };
});
