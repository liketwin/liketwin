(() => {
    const orderId = /^lt-inline-[a-f0-9]{32}$/;
    const states = {
        waiting:"بانتظار الدفع", partial:"دفعة جزئية", confirming:"جارٍ تأكيد التحويل",
        confirmed:"تأكد التحويل على الشبكة", sending:"جارٍ تسوية الدفعة",
        completed:"تم تأكيد الدفع وتفعيل الخطة", quote_expired:"انتهت صلاحية المبلغ المعروض",
        expired:"انتهت صلاحية الطلب", failed:"تعذرت معالجة الدفعة", refunded:"تم رد الدفعة",
        review:"الدفعة بحاجة إلى مراجعة",
    };

    window.setupDirectCheckout = async ({userId, getPlan, onComplete}) => {
        const el = id => document.getElementById(id);
        const section = el("nowInlineCheckout");
        if (!section || !userId) return;

        const asset = el("nowAsset");
        const start = el("nowStart");
        const status = el("nowStatus");
        const previous = el("nowPrevious");
        const canvas = el("directPhoneCanvas");
        let order = null;
        let busy = false;
        let generation = 0;
        let timer;
        let qrAddress = "";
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

        function render() {
            start.disabled = busy || !asset.value;
            asset.disabled = busy;
            el("nowInvoice").hidden = !order;
            const instructions = el("nowInstructions");
            const payable = order?.state === "waiting" && order.address && Date.parse(order.expires_at) > Date.now();
            instructions.hidden = !payable;
            canvas.hidden = !payable || qrAddress !== order.address;
            if (!order) return;

            el("nowNumber").textContent = order.id.slice(10, 22).toUpperCase();
            el("nowState").textContent = states[order.state] || "قيد المعالجة";
            if (!payable) return;
            el("nowAmount").textContent = order.amount + " " + order.symbol;
            el("nowNetwork").textContent = order.network;
            el("nowAddress").textContent = order.address;
            el("nowExpires").textContent = "المبلغ صالح حتى " + new Date(order.expires_at).toLocaleTimeString("ar", {
                hour:"2-digit", minute:"2-digit",
            });
            const address = order.address;
            if (qrAddress !== address) void import("./invoice-qr.js").then(({drawQr}) => {
                if (instructions.hidden || order?.address !== address || qrAddress === address) return;
                drawQr(canvas, address);
                qrAddress = address;
                canvas.hidden = false;
            }).catch(() => {
                if (order?.address === address) status.textContent = "تعذّر عرض الرمز. يمكنك نسخ العنوان.";
            });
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
            generation++;
            order = null;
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

        el("nowCopy").addEventListener("click", async () => {
            if (!order?.address || el("nowInstructions").hidden) return;
            try {
                await navigator.clipboard.writeText(order.address);
                status.textContent = "تم نسخ عنوان الإيداع.";
            } catch (_) {
                status.textContent = "يمكنك تحديد العنوان ونسخه يدويًا.";
            }
        });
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
            el("nowSandbox").hidden = !config.sandbox;
            section.hidden = false;
            render();
            void loadHistory();
            const id = new URL(location.href).searchParams.get("nowpayments_inline");
            if (orderId.test(id || "")) await show("/orders/" + id);
        } catch (_) {}
    };
})();
