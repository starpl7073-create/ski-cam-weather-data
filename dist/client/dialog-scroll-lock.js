(function (window, document) {
  let depth = 0;
  let scrollY = 0;
  const previous = {};
  const boundDialogs = new WeakSet();

  function acquire() {
    depth += 1;
    if (depth !== 1) return;
    scrollY = window.scrollY || 0;
    const style = document.body.style;
    previous.position = style.position || '';
    previous.top = style.top || '';
    previous.left = style.left || '';
    previous.right = style.right || '';
    previous.width = style.width || '';
    previous.overflow = style.overflow || '';
    document.documentElement.classList.add('dialog-scroll-locked');
    style.position = 'fixed';
    style.top = '-' + scrollY + 'px';
    style.left = '0';
    style.right = '0';
    style.width = '100%';
    style.overflow = 'hidden';
  }

  function release() {
    if (depth === 0) return;
    depth -= 1;
    if (depth !== 0) return;
    const style = document.body.style;
    document.documentElement.classList.remove('dialog-scroll-locked');
    style.position = previous.position;
    style.top = previous.top;
    style.left = previous.left;
    style.right = previous.right;
    style.width = previous.width;
    style.overflow = previous.overflow;
    window.scrollTo(0, scrollY);
  }

  function bind(dialog) {
    if (!dialog || boundDialogs.has(dialog)) return;
    boundDialogs.add(dialog);
    const showModal = dialog.showModal.bind(dialog);
    dialog.showModal = function () {
      if (dialog.open) return showModal();
      acquire();
      try {
        return showModal();
      } catch (error) {
        release();
        throw error;
      }
    };
    dialog.addEventListener('close', release);
  }

  window.snowEyeDialogScroll = { acquire, release, bind };
})(window, document);
