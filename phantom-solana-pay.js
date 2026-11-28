(() => {
    const merchantWallet = "CYt9PoohiV12oGmr3XAQMz4psBRbanegu8Ewg5jPQkHa";

    const solanaSignature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
    const mobile = /Android|iPad|iPhone|iPod/i.test(navigator.userAgent) ||
        (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
    const statuses = {waiting:"بانتظار الدفع", completed:"تم تأكيد الدفع وتفعيل الخطة", expired:"انتهت صلاحية الفاتورة"};
    const explorers = {
        solana:"https://explorer.solana.com/tx/", bsc:"https://bscscan.com/tx/",
        opbnb:"https://opbnb.bscscan.com/tx/", polygon:"https://polygonscan.com/tx/",
        tron:"https://tronscan.org/#/transaction/", litecoin:"https://litecoinspace.org/tx/",
    };
    window.setupDirectCheckout = async ({userId, getPlan, onComplete}) => {
        const el = id => document.getElementById(id);
        const section = el("solanaCheckout");
        if (!section || !userId) return;
        const select = el("directAsset");
        const start = el("directStart");
        const recheck = el("directRecheck");
        const invoice = el("directInvoice");
        const qr = el("directPhoneCanvas");
        const choices = el("directPhantomPay");
        const connect = el("directWalletConnect");
        const trustLink = el("directTrustWalletLink");
        const hint = el("directWalletConnectHint");
        const history = el("directPrevious");
        const message = el("solanaStatus");
        let configured = {};
        let order = null;
        let busy = false;
        let attempt = null;
        let pairingUri = "";
        let renderedUri = "";
        let wallet = null;
        let signing = false;
        let project = "";
        let timer;
        let revision = 0;
        let plan = getPlan();

        async function request(path, data, signal) {
            const options = {credentials:"include", cache:"no-store", signal};
            if (data !== undefined) {
                options.method = "POST";
                options.headers = {"Content-Type":"application/json"};
                options.body = JSON.stringify(data);
            }
            const response = await fetch(CONFIG.API + "/api/payments/direct" + path, options);
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                const detail = typeof body.detail === "string" ? body.detail : body.detail?.message;
                throw new Error(detail || body.message || "تعذّر الاتصال بخدمة الدفع.");
            }
            return body;
        }

        function rememberAttempt(id, signature) {
            attempt = {signature, checks:0, nextCheck:0, checking:false};
            try {
                window.sessionStorage.setItem("liketwin-solana-attempt:" + id, signature);
            } catch (_) {
                // The current page can still track the transaction.
            }
            message.textContent = "جارٍ التحقق من وصول الدفعة على Solana…";
        }

        async function verifyAttempt(id) {
            const current = attempt;
            if (!current || order?.state === "completed" || current.checking ||
                current.checks >= 3 || Date.now() < current.nextCheck) return;
            current.checking = true;
            current.checks++;
            try {
                const result = await request("/orders/" + id + "/verify", {signature:current.signature}, AbortSignal.timeout(8000));
                if (current !== attempt || order?.state === "completed") return;
                if (result.completed) {
                    current.checks = 3;
                    message.textContent = "تم التحقق من الدفعة. جارٍ تحديث حالة الفاتورة…";
                } else {
                    message.textContent = "لم يتأكد وصول الدفعة بعد. يمكنك فتح رابط المعاملة لمتابعتها.";
                }
            } catch (_) {
                if (current === attempt && order?.state !== "completed") {
                    message.textContent = "تعذّر الاتصال بخدمة التحقق. يمكنك فتح رابط المعاملة لمتابعتها.";
                }
            } finally {
                current.checking = false;
                current.nextCheck = Date.now() + 8000;
            }
        }

        function render() {
            invoice.hidden = !order;
            select.disabled = busy;
            start.disabled = busy || !select.value;
            recheck.disabled = busy;
            history.disabled = busy;
            if (!order) {
                choices.hidden = true;
                qr.hidden = true;
                trustLink.removeAttribute("href");
                return;
            }

            el("directOrderNumber").textContent = order.id.slice(0, 12).toUpperCase();
            el("directOrderAmount").textContent = order.amount + " " + order.label.split(" — ")[0];
            const state = el("directInvoiceState");
            state.textContent = order.state === "waiting" && attempt ? "بانتظار تأكيد الدفع" : statuses[order.state];
            state.dataset.state = order.state;
            const expires = el("directExpires");
            expires.hidden = order.state !== "waiting";
            expires.textContent = "تنتهي الساعة " + new Intl.DateTimeFormat("ar", {
                hour:"2-digit", minute:"2-digit",
            }).format(new Date(order.expires_at));
            const tx = el("directTxLink");
            const signature = order.signature || attempt?.signature;
            tx.hidden = !signature || !explorers[order.network];
            if (!tx.hidden) tx.href = explorers[order.network] + encodeURIComponent(signature);

            const canPay = order.state === "waiting" && !attempt && order.wallet === merchantWallet &&
                order.network === "solana" && Date.parse(order.expires_at) > Date.now();
            choices.hidden = !canPay;
            connect.disabled = busy || !project;
            connect.textContent = wallet ? "أكّد الدفع في محفظتك" : "اتصل بمحفظتك عبر WalletConnect";
            const pairing = canPay && pairingUri;
            qr.hidden = !pairing || renderedUri !== pairingUri;
            hint.hidden = !canPay || Boolean(project && !pairing);
            hint.textContent = project ? "امسح الرمز من خيار WalletConnect في محفظتك للاتصال." :
                "الدفع عبر WalletConnect غير متاح حتى يتم إعداد معرّف المشروع.";
            trustLink.hidden = !mobile || !(pairing || (canPay && signing && wallet?.isTrust));
            if (trustLink.hidden) trustLink.removeAttribute("href");
            else trustLink.href = pairing ? "https://link.trustwallet.com/wc?uri=" + encodeURIComponent(pairingUri) : "trust://";
            if (pairing && renderedUri !== pairingUri) {
                const uri = pairingUri;
                void import("./invoice-qr.js").then(({drawQr}) => {
                    if (pairingUri !== uri || choices.hidden) return;
                    drawQr(qr, uri);
                    renderedUri = uri;
                    qr.hidden = false;
                }).catch(() => {
                    if (pairingUri === uri) message.textContent = "تعذّر عرض رمز الاتصال.";
                });
            }
        }

        async function refreshHistory() {
            try {
                const {orders} = await request("/orders");
                history.replaceChildren(new Option("اختر فاتورة", ""));
                for (const item of orders) {
                    const summary = item.id.slice(0, 12).toUpperCase() + " · " + item.amount + " " + item.label;
                    history.add(new Option(summary, item.id));
                }
                el("directHistory").hidden = !orders.length;
            } catch (_) {}
        }

        async function checkAssets() {
            if (busy) return;
            busy = true;
            render();
            try {
                const {assets} = await request("/solana-availability");
                const ready = Object.entries(configured).filter(([key]) => assets[key] === "available");
                const unavailable = Object.keys(configured).filter(key => assets[key] !== "available");
                const selected = select.value;
                select.replaceChildren(new Option("اختر العملة", ""));
                for (const [key, label] of ready) select.add(new Option(label.split(" — ")[0], key));
                if (ready.some(([key]) => key === selected)) select.value = selected;
                const availability = el("directUnavailable");
                availability.hidden = !unavailable.length;
                availability.textContent = unavailable.map(key => configured[key].split(" — ")[0]).join("، ") + " غير متاحة مؤقتًا.";
                recheck.hidden = !unavailable.length;
                message.textContent = "";
            } catch (error) {
                message.textContent = error.message;
                recheck.hidden = false;
            } finally {
                busy = false;
                render();
            }
        }

        function resetInvoice() {
            clearTimeout(timer);
            revision++;
            order = null;
            pairingUri = "";
            renderedUri = "";
            if (wallet) void wallet.disconnect().catch(() => {});
            wallet = null;
            attempt = null;
            const url = new URL(location.href);
            url.searchParams.delete("direct_order");
            window.history.replaceState(window.history.state, "", url);
            render();
        }

        async function refresh(id, version) {
            try {
                const state = order?.state;
                const value = await request("/orders/" + id);
                if (version !== revision) return;
                order = value;
                render();
                if (state !== "completed" && value.state === "completed") {
                    message.textContent = "";
                    void Promise.resolve().then(onComplete).catch(() => {});
                    void refreshHistory();
                }
            } catch (_) {
                // A transient error must not stop monitoring an existing invoice.
            } finally {
                if (version === revision && order?.state !== "completed") {
                    void verifyAttempt(id);
                    timer = setTimeout(() => void refresh(id, version), order?.state === "expired" ? 30000 : 8000);
                }
            }
        }

        function showOrder(value) {
            order = value;
            renderedUri = "";
            const url = new URL(location.href);
            url.searchParams.set("direct_order", value.id);
            window.history.replaceState(window.history.state, "", url);
            const version = revision;
            if (value.state !== "completed") timer = setTimeout(() => void refresh(value.id, version), 3200);
            render();
        }

        async function changeOrder(path, data) {
            if (busy || (data && !select.value)) return;
            resetInvoice();
            busy = true;
            message.textContent = "جارٍ تجهيز الفاتورة…";
            render();
            try {
                const value = await request(path, data);
                showOrder(value);
                let signature;
                try {
                    signature = window.sessionStorage.getItem("liketwin-solana-attempt:" + value.id);
                } catch (_) {}
                if (value.network === "solana" && value.state !== "completed" && signature && solanaSignature.test(signature)) {
                    rememberAttempt(value.id, signature);
                    void verifyAttempt(value.id);
                } else {
                    message.textContent = "";
                }
                if (data) void refreshHistory();
            } catch (error) {
                message.textContent = error.message;
                recheck.hidden = false;
            } finally {
                busy = false;
                render();
            }
        }

        select.addEventListener("change", () => {
            if (order) resetInvoice();
            message.textContent = "";
            render();
        });
        start.addEventListener("click", () => void changeOrder("/orders", {plan_id:getPlan(), asset:select.value, invoice_version:3}));
        recheck.addEventListener("click", () => void checkAssets());
        connect.addEventListener("click", async () => {
            if (busy || choices.hidden || !project) return;
            const current = order;
            const version = revision;
            const path = "/orders/" + current.id;
            busy = true;
            render();
            try {
                if (!wallet) {
                    message.textContent = "جارٍ تجهيز اتصال المحفظة…";
                    const {pairSolana} = await import("./liketwin-solana-walletconnect.js");
                    const session = await pairSolana(project, uri => {
                        if (version !== revision) return;
                        pairingUri = uri;
                        message.textContent = "بانتظار موافقتك على الاتصال في المحفظة.";
                        render();
                    });
                    if (version !== revision || order?.state !== "waiting") {
                        void session.disconnect().catch(() => {});
                        return;
                    }
                    wallet = session;
                    message.textContent = "تم الاتصال. اضغط تأكيد الدفع وراجع المبلغ وعنوان الاستلام في المحفظة.";
                    return;
                }

                message.textContent = "راجع المبلغ وعنوان الاستلام في المحفظة ثم وافق على المعاملة.";
                const {transaction} = await request(path + "/transaction", {address:wallet.address}, AbortSignal.timeout(15000));
                if (version !== revision || order?.state !== "waiting") return;
                signing = true;
                render();
                const signed = await wallet.sign(transaction);
                signing = false;
                render();
                if (version !== revision || order?.state !== "waiting") return;
                const result = await request(path + "/broadcast", {transaction:signed}, AbortSignal.timeout(15000));
                if (version !== revision) return;
                if (!solanaSignature.test(result.signature || "")) throw new Error("تعذّر قراءة معرّف المعاملة.");
                rememberAttempt(current.id, result.signature);
                void verifyAttempt(current.id);
            } catch (error) {
                if (version === revision) {
                    message.textContent = error.message || "تعذّر إكمال الدفع. راجع حالة الفاتورة قبل إعادة المحاولة.";
                }
            } finally {
                pairingUri = "";
                signing = false;
                busy = false;
                render();
            }
        });
        el("directReset").addEventListener("click", () => {
            resetInvoice();
            message.textContent = "";
            select.focus();
        });
        history.addEventListener("change", () => {
            if (/^[0-9a-f]{32}$/.test(history.value)) void changeOrder("/orders/" + history.value);
        });
        window.addEventListener("load", render, {once:true});
        window.addEventListener("focus", render);
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden) render();
        });
        const summary = el("summaryPlan");
        if (summary) new MutationObserver(() => {
            if (plan === getPlan() || busy) return;
            plan = getPlan();
            resetInvoice();
            message.textContent = "";
        }).observe(summary, {childList:true, characterData:true, subtree:true});

        try {
            const config = await request("/config");
            if (config.solana_walletconnect !== true) return;
            if (/^[a-f0-9]{32}$/i.test(config.walletconnect_project_id || "")) project = config.walletconnect_project_id;
            configured = config.assets || {};
            section.hidden = false;
            if (Object.keys(configured).length) await checkAssets();
            else {
                el("directNewInvoice").hidden = true;
                message.textContent = "الدفع عبر Solana غير متاح مؤقتًا.";
            }
            void refreshHistory();
            const id = new URL(location.href).searchParams.get("direct_order");
            if (/^[0-9a-f]{32}$/.test(id || "")) await changeOrder("/orders/" + id);
        } catch (_) {}
    };
})();
