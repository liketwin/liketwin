(() => {
    "use strict";

    const merchantWallet = "CYt9PoohiV12oGmr3XAQMz4psBRbanegu8Ewg5jPQkHa";
    const symbols = {sol: "SOL", usdcsol: "USDC", usdtsol: "USDT"};
    const status = document.getElementById("status");
    const invoice = document.getElementById("invoice");
    const open = document.getElementById("open-phantom");
    const token = new URLSearchParams(location.search).get("r") || "";
    const tokenPattern = /^(?:[1-9A-HJ-NP-Za-km-z]{8}~){3,5}[1-9A-HJ-NP-Za-km-z]{1,8}$/;
    const reference = tokenPattern.test(token) ? token.replaceAll("~", "") : "";

    if (reference.length < 32 || reference.length > 44) {
        status.textContent = "رابط الفاتورة غير صالح. امسح الرمز الجديد من صفحة الدفع.";
        return;
    }

    const path = "/solana-pay/" + reference;
    let expiry = 0;
    let opened = false;
    open.addEventListener("click", event => {
        if (opened || Date.now() >= expiry) {
            event.preventDefault();
            if (Date.now() >= expiry) {
                invoice.hidden = true;
                status.hidden = false;
                status.textContent = "انتهت صلاحية الفاتورة.";
            }
            return;
        }

        opened = true;
        open.setAttribute("aria-disabled", "true");
        status.hidden = false;
        status.textContent = "إذا وافقت في Phantom، ارجع إلى صفحة الفاتورة الأصلية لمتابعة التأكيد قبل إعادة الدفع.";
    });

    (async () => {
        try {
            const response = await fetch(path, {
                cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(12000),
            });
            if (response.status === 409) {
                status.textContent = "الرابط غير متاح. ارجع إلى صفحة الفاتورة الأصلية لمراجعة حالتها.";
                return;
            }
            if (!response.ok) throw new Error("Invalid invoice response");

            const details = await response.json();
            expiry = Date.parse(details.expires_at);
            const validAmount = typeof details.amount === "string" &&
                /^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(details.amount) && Number(details.amount) > 0;
            if (details.recipient !== merchantWallet || !Object.hasOwn(symbols, details.asset) ||
                !validAmount || !Number.isFinite(expiry) || Date.now() >= expiry) {
                status.textContent = "تعذّر التحقق من تفاصيل الدفع. ارجع إلى صفحة الفاتورة الأصلية.";
                return;
            }
            document.getElementById("amount").textContent = details.amount + " " + symbols[details.asset];
            document.getElementById("recipient").textContent = merchantWallet;
            open.href = "solana:https://liketwin.com" + path;
            invoice.hidden = false;
            status.hidden = true;
        } catch (_) {
            status.textContent = "تعذّر فتح الفاتورة. أعد مسح الرمز من صفحة LIKETWIN.";
        }
    })();
})();
