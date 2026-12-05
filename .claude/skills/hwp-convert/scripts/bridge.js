// rhwp 페이지(https://edwardkim.github.io/rhwp/)에 javascript_tool 로 한 번 실행한다.
// 1) 사용자가 Ctrl+V 하면 클립보드의 "RHWPBRIDGE:<html>" 을 가로채 서식 있는 붙여넣기로 바꿔 넣는다.
// 2) "HWP 형식으로 저장" 때 만들어지는 Blob 을 window.__blobs 에 붙잡아 둔다(해시 비교·다시 열기용).
// 페이지를 새로 고치면 사라지므로 새로 고친 뒤에는 다시 실행한다.
(() => {
  window.__bridge = { status: 'waiting' };
  if (window.__bridgeHandler) window.removeEventListener('paste', window.__bridgeHandler, true);
  window.__bridgeHandler = (e) => {
    const txt = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!txt || !txt.startsWith('RHWPBRIDGE:')) return;          // 평범한 붙여넣기는 그대로 둔다
    e.preventDefault(); e.stopImmediatePropagation();
    const html = txt.slice('RHWPBRIDGE:'.length);
    const ta = document.querySelector('textarea[aria-label="문서 편집 입력"]');
    const dt = new DataTransfer(); dt.setData('text/html', html);
    setTimeout(() => {
      ta.focus();
      ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      window.__bridge = { status: 'pasted', htmlLen: html.length, imgs: (html.match(/<img /g) || []).length };
    }, 0);
  };
  window.addEventListener('paste', window.__bridgeHandler, true);

  window.__blobs = window.__blobs || [];
  if (!window.__origCOU) {
    window.__origCOU = URL.createObjectURL;
    URL.createObjectURL = function (b) {
      try { if (b instanceof Blob) window.__blobs.push({ size: b.size, type: b.type, blob: b }); } catch (_) {}
      return window.__origCOU.apply(this, arguments);
    };
  }
  window.__anchors = window.__anchors || [];
  if (!window.__origAClick) {
    window.__origAClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      window.__anchors.push({ download: this.download, href: (this.href || '').slice(0, 60) });
      return window.__origAClick.apply(this, arguments);
    };
  }
  const ta = document.querySelector('textarea[aria-label="문서 편집 입력"]');
  if (ta) ta.focus();
  return { installed: true, hasDocument: window.rhwpStudio?.automation.getContext().hasDocument };
})()
