(() => {
    const orderId = /^lt-inline-[a-f0-9]{32}$/;
    const states = {
        waiting:"بانتظار الدفع", partial:"دفعة جزئية", confirming:"جارٍ تأكيد التحويل",
        confirmed:"تأكد التحويل على الشبكة", sending:"جارٍ تسوية الدفعة",
        quote_expired:"انتهت صلاحية المبلغ المعروض",
        expired:"انتهت صلاحية الطلب", failed:"تعذرت معالجة الدفعة", refunded:"تم رد الدفعة",
        review:"الدفعة بحاجة إلى مراجعة",
    };

    const networkLabels = {
        "Solana": "شبكة سولانا",
        "BNB Smart Chain": "شبكة بينانس سمارت تشين",
    };
    const expiryClock = new Intl.DateTimeFormat("ar-MA-u-nu-latn", {
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });

    function solanaPayValue(value) {
        if (value?.asset !== "sol" || value.network !== "Solana" ||
            typeof value.address !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.address) ||
            typeof value.amount !== "string" || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,9})?$/.test(value.amount) ||
            Number(value.amount) <= 0) return "";
        return "solana:" + value.address + "?amount=" + value.amount;
    }

    function trustWalletValue(value, solanaPay) {
        let asset = "";
        if (solanaPay) {
            asset = "c501";
        } else if (value?.asset === "bnbbsc" && value.network === "BNB Smart Chain" &&
            typeof value.address === "string" && /^0x[0-9a-fA-F]{40}$/.test(value.address) &&
            typeof value.amount === "string" && /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/.test(value.amount) &&
            /[1-9]/.test(value.amount)) {
            asset = "c20000714";
        }
        if (!asset) return "";
        const params = new URLSearchParams({asset, address: value.address, amount: value.amount});
        return "trust://send?" + params.toString();
    }

    function payableInvoice(invoice) {
        return invoice?.state === "waiting" && !!invoice.address && Date.parse(invoice.expires_at) > Date.now();
    }

    window.setupDirectCheckout = async ({userId, getPlan, onComplete}) => {
        const el = id => document.getElementById(id);
        const section = el("nowInlineCheckout");
        if (!section || !userId) return;

        const asset = el("nowAsset");
        const start = el("nowStart");
        const status = el("nowStatus");
        const previous = el("nowPrevious");
        const canvas = el("directPhoneCanvas");
        const qrToggle = el("nowToggleQr");
        const walletButtons = el("nowWalletButtons");
        const solanaWallet = el("nowOpenSolanaWallet");
        const trustWallet = el("nowOpenTrustWallet");
        const copyButtons = [
            {button: el("nowCopy"), field: "address", error: "يمكنك تحديد العنوان ونسخه يدويًا."},
            {button: el("nowCopyAmount"), field: "amount", error: "يمكنك نسخ المبلغ الظاهر يدويًا."},
        ];
        let sandbox = false;
        let order = null;
        let busy = false;
        let generation = 0;
        let timer;
        let renderedQr = "";
        let drawQr, loadQr;
        let rawAddressQr = false;
        let selectedPlan = getPlan();

        async function request(path, data) {
            const opts = {credentials:"include", cache:"no-store", signal:AbortSignal.timeout(25000)};
            if (data) {
                Object.assign(opts, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
            }
            const response = await fetch(CONFIG.API + "/api/payments/nowpayments/inline" + path, opts);
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(typeof payload.detail === "string" ? payload.detail : "تعذّر الاتصال بخدمة الدفع.");
            }
            return payload;
        }

        function updateWalletLink(link, href) {
            link.hidden = !href;
            if (href) link.setAttribute("href", href);
            else link.removeAttribute("href");
        }

        function render() {
            start.disabled = busy || !asset.value;
            asset.disabled = busy;
            el("nowInvoice").hidden = !order;
            const completed = order?.state === "completed";
            el("nowSuccess").hidden = !completed;
            el("nowState").hidden = completed;
            const instructions = el("nowInstructions");
            const payable = payableInvoice(order);
            instructions.hidden = !payable;
            const solanaPay = payable ? solanaPayValue(order) : "";
            const mobileSolana = sandbox ? "" : solanaPay;
            const mobileTrust = !sandbox && payable ? trustWalletValue(order, solanaPay) : "";
            updateWalletLink(solanaWallet, mobileSolana);
            updateWalletLink(trustWallet, mobileTrust);
            walletButtons.hidden = !mobileSolana && !mobileTrust;
            const qrValue = payable ? (!rawAddressQr && solanaPay ? solanaPay : order.address) : "";
            qrToggle.hidden = !solanaPay;
            qrToggle.setAttribute("aria-pressed", String(rawAddressQr));
            qrToggle.textContent = rawAddressQr ? "عرض رمز العنوان والمبلغ" : "عرض رمز العنوان فقط";
            if (!payable) canvas.hidden = true;
            if (!order) return;

            el("nowNumber").textContent = order.id.slice(10, 22).toUpperCase();
            el("nowState").textContent = completed ? "" : states[order.state] || "قيد المعالجة";
            if (!payable) return;
            el("nowAmount").textContent = order.amount + " " + order.symbol;
            el("nowNetwork").textContent = networkLabels[order.network] || order.network;
            el("nowAddress").textContent = order.address;
            el("nowExpires").textContent = expiryClock.format(new Date(order.expires_at));
            if (!drawQr) {
                if (!loadQr) {
                    loadQr = import("./invoice-qr.js").then(module => {
                        drawQr = module.drawQr;
                        render();
                    }).catch(() => {
                        loadQr = null;
                        if (payableInvoice(order)) status.textContent = "تعذّر عرض الرمز. يمكنك نسخ العنوان.";
                    });
                }
                return;
            }
            try {
                if (renderedQr !== qrValue) {
                    drawQr(canvas, qrValue);
                    renderedQr = qrValue;
                }
                canvas.hidden = false;
            } catch (_) {
                canvas.hidden = true;
                status.textContent = "تعذّر عرض الرمز. يمكنك نسخ العنوان.";
            }
        }

        async function loadHistory() {
            try {
                const result = await request("/orders");
                previous.replaceChildren(new Option("اختر طلبًا", ""));
                for (const item of result.orders) {
                    previous.add(new Option(item.id.slice(10, 22).toUpperCase() + " · " + item.amount + " " + item.symbol, item.id));
                }
                el("nowHistory").hidden = !result.orders.length;
            } catch (_) {}
        }

        function remember(id) {
            const url = new URL(location.href);
            if (id) url.searchParams.set("nowpayments_inline", id);
            else url.searchParams.delete("nowpayments_inline");
            history.replaceState(history.state, "", url);
        }

        function reset() {
            clearTimeout(timer);
            for (const item of copyButtons) {
                clearTimeout(item.timer);
                item.button.textContent = item.label;
            }
            generation++;
            order = null;
            rawAddressQr = false;
            remember(null);
            render();
        }

        async function refresh(id, version) {
            try {
                const value = await request("/orders/" + id);
                if (version !== generation) return;
                const wasCompleted = order?.state === "completed";
                order = value;
                if (!wasCompleted && value.state === "completed") {
                    status.textContent = "";
                    void Promise.resolve().then(onComplete).catch(() => {});
                    void loadHistory();
                }
            } catch (_) {
                // Preserve the current invoice during a temporary API failure.
            }
            if (version !== generation) return;
            render();
            if (order?.state !== "completed" && order?.state !== "refunded") {
                timer = setTimeout(() => void refresh(id, version), order?.state === "quote_expired" ? 30000 : 8000);
            }
        }

        async function show(path, data) {
            if (busy) return;
            reset();
            busy = true;
            render();
            status.textContent = "جارٍ تجهيز طلب الدفع…";
            try {
                order = await request(path, data);
                remember(order.id);
                status.textContent = "";
                if (order.state !== "completed") timer = setTimeout(() => void refresh(order.id, generation), 3500);
                if (data) void loadHistory();
            } catch (error) {
                status.textContent = error.message;
            } finally {
                busy = false;
                render();
            }
        }

        qrToggle.addEventListener("click", () => {
            if (qrToggle.hidden || !order || Date.parse(order.expires_at) <= Date.now()) return;
            rawAddressQr = !rawAddressQr;
            render();
        });
        for (const link of [solanaWallet, trustWallet]) {
            link.addEventListener("click", event => {
                if (!sandbox && payableInvoice(order) && link.hasAttribute("href")) return;
                event.preventDefault();
                render();
            });
        }
        for (const item of copyButtons) {
            item.label = item.button.textContent;
            item.button.addEventListener("click", async () => {
                if (!payableInvoice(order)) return;
                const invoiceVersion = generation;
                try {
                    await navigator.clipboard.writeText(order[item.field]);
                    if (invoiceVersion !== generation || !payableInvoice(order)) return;
                    clearTimeout(item.timer);
                    item.button.textContent = "تم النسخ";
                    item.timer = setTimeout(() => {
                        item.button.textContent = item.label;
                    }, 1000);
                } catch (_) {
                    if (invoiceVersion === generation) status.textContent = item.error;
                }
            });
        }
        asset.addEventListener("change", () => { status.textContent = ""; render(); });
        start.addEventListener("click", () => void show("/orders", {plan_id:getPlan(), asset:asset.value}));
        previous.addEventListener("change", () => {
            if (orderId.test(previous.value)) void show("/orders/" + previous.value);
        });
        const summary = el("summaryPlan");
        if (summary) new MutationObserver(() => {
            if (selectedPlan === getPlan() || busy) return;
            selectedPlan = getPlan();
            reset();
            status.textContent = "";
        }).observe(summary, {childList:true, characterData:true, subtree:true});

        try {
            const config = await request("/config");
            if (!config.enabled) return;
            for (const [code, [symbol, network]] of Object.entries(config.assets)) {
                asset.add(new Option(symbol + " — " + network, code));
            }
            sandbox = config.sandbox === true;
            el("nowSandbox").hidden = !sandbox;
            section.hidden = false;
            render();
            void loadHistory();
            const id = new URL(location.href).searchParams.get("nowpayments_inline");
            if (orderId.test(id || "")) await show("/orders/" + id);
        } catch (_) {}
    };
})();
