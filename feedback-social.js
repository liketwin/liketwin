(() => {
    const form = document.getElementById("ltFeedbackForm");
    const message = document.getElementById("ltFeedbackMessage");
    const status = document.getElementById("ltFeedbackStatus");
    const send = form.querySelector("button[type=submit]");
    let pending;

    document.querySelectorAll("[data-lt-dialog]").forEach(button => {
        button.addEventListener("click", () => {
            const dialog = document.getElementById(button.dataset.ltDialog);
            dialog.showModal();
            if (button.closest("#mobileMenu")) {
                dialog.addEventListener("close", () => {
                    document.getElementById("navToggleBtn").focus();
                }, { once: true });
            }
        });
    });
    document.querySelectorAll("[data-lt-close]").forEach(button => {
        button.addEventListener("click", () => button.closest("dialog").close());
    });

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (send.disabled) return;
        const text = message.value.trim();
        if (!text) {
            status.textContent = "اكتب رأيك أولًا.";
            status.dataset.state = "error";
            message.focus();
            return;
        }
        if (pending?.message !== text) pending = { id: crypto.randomUUID(), message: text };
        send.disabled = true;
        message.readOnly = true;
        status.textContent = "جارٍ الإرسال…";
        status.dataset.state = "";
        try {
            const response = await fetch(form.action, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...pending, website: form.elements.website.value }),
            });
            const result = await response.json();
            if (response.status === 429) {
                status.textContent = "تم إرسال عدة آراء مؤخرًا. حاول بعد قليل.";
                status.dataset.state = "error";
                return;
            }
            if (!response.ok || result.ok !== true) throw new Error("Feedback was not saved");
            form.reset();
            pending = undefined;
            status.textContent = "شكرًا لك! وصلنا رأيك.";
            status.dataset.state = "success";
        } catch {
            status.textContent = "تعذّر تأكيد الإرسال. حاول مرة أخرى.";
            status.dataset.state = "error";
        } finally {
            send.disabled = false;
            message.readOnly = false;
        }
    });
})();
