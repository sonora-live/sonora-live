// A browser that translates the page (Chrome offers it to whoever reads none of its languages) takes each text out of the
// page and puts its own words there, in a <font>. What changes from then on is written into the text that is no longer
// shown: the button would say "Mute" while one is muted, and the score "1 of 3" on every page. So a text that changes
// takes its place again. (It is then in the language of the app: Google's translator, tried, comes back to no place where
// it has been. Better than the wrong word in one's own language.)
//
// And a text that goes away is taken out of a page it is no longer in: its translation would stay ("Camera off MS", where
// the camera is off and no delay is shown any more). So that goes with it.

import { options } from 'preact';

export function followTranslator(root: Node): void {
  /** what stands on the page for a text that was taken out */
  const standIn = new WeakMap<Node, ChildNode>();
  const watch = new MutationObserver((changes) => {
    for (const { type, target, removedNodes, addedNodes, previousSibling, nextSibling } of changes) {
      if (type === 'characterData') {
        const font = standIn.get(target);
        if (!target.parentNode && font?.parentNode) font.replaceWith(target);
        continue;
      }
      const [text] = removedNodes;
      if (text?.nodeType !== Node.TEXT_NODE || text.parentNode) continue;
      const font = [...addedNodes, previousSibling, nextSibling].find((n) => n?.nodeName === 'FONT');
      if (!font) continue;
      standIn.set(text, font as ChildNode);
      watch.observe(text, { characterData: true });
    }
  });
  watch.observe(root, { childList: true, subtree: true });

  const { unmount } = options;
  options.unmount = (vnode) => {
    // (`__e` is what the vnode stands for on the page: Preact's own name for it, the same in every release)
    if (typeof vnode.type !== 'string' && typeof vnode.type !== 'function') {
      const text = (vnode as unknown as { __e?: Node | null }).__e;
      if (text) standIn.get(text)?.remove();
    }
    unmount?.(vnode);
  };
}
