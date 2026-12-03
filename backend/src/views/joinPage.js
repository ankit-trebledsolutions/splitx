/**
 * The page behind a group invite link (https://<host>/join/<code>), for a
 * phone that does not have the app, or has a build from before App Links, or
 * for a laptop. A phone with the app never sees it: Android opens the app
 * straight to its Join screen (see mobile/app.json intentFilters).
 *
 * One self-contained HTML document: the group, who invited them, how many
 * are in, and two ways on:
 *   - "Open in <app>": on Android an intent link (installed, the app opens
 *     on the Join screen; not installed, Chrome goes to the fallback). On an
 *     iPhone the app's own splix://join/<code> address.
 *   - "Get the app": the App Store and Google Play buttons, for whichever
 *     store address is set (APP_STORE_URL, PLAY_STORE_URL). Until the app is
 *     on Google Play, Android gets the newest APK from the App Updates
 *     settings instead. A tap first copies the invite link, so the freshly
 *     installed app can offer "Paste to join".
 */
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  );

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const GROUP_TYPE_LABEL = {
  trip: 'trip',
  home: 'home',
  couple: 'couple',
  event: 'event',
  other: 'group',
};

// The Android intent link: opens the app on splix://join/<code> when it is
// installed, otherwise sends Chrome to `fallback`.
const intentLink = ({ code, androidPackage, fallback }) =>
  `intent://join/${encodeURIComponent(code)}#Intent;scheme=splix;package=${androidPackage};` +
  `S.browser_fallback_url=${encodeURIComponent(fallback)};end`;

const styles = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #060D11; color: #E6F1F5; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 24px 16px; }
  .card { width: 100%; max-width: 420px; background: #0E171D; border: 1px solid #1C2A33; border-radius: 20px; padding: 28px 24px; text-align: center; }
  .brand { display: flex; align-items: center; justify-content: center; gap: 10px; color: #8A97A6; font-size: 14px; font-weight: 600; letter-spacing: .4px; }
  .brand img { width: 28px; height: 28px; border-radius: 50%; object-fit: contain; }
  .eyebrow { margin: 26px 0 6px; color: #8A97A6; font-size: 12px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; }
  h1 { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 800; overflow-wrap: anywhere; }
  .meta { margin: 10px 0 0; color: #B7C3CC; font-size: 14px; }
  .desc { margin: 14px 0 0; color: #8A97A6; font-size: 14px; }
  .actions { display: grid; gap: 10px; margin-top: 26px; }
  .btn { display: block; padding: 14px 16px; border-radius: 12px; font-weight: 700; text-decoration: none; }
  .btn-primary { color: #04121C; background: linear-gradient(90deg, #4A8CFF, #00E5A0); }
  .btn-secondary { color: #E6F1F5; background: #15212A; border: 1px solid #243440; }
  .hidden { display: none; }
  .code { margin-top: 22px; color: #8A97A6; font-size: 13px; }
  .code b { display: inline-block; margin-left: 6px; padding: 4px 10px; border-radius: 8px; background: #15212A; color: #00E5A0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 1.5px; }
  .foot { margin: 22px 0 0; color: #5F6D79; font-size: 12px; }
`;

const shell = ({ title, description, appName, logoUrl, nonce, body, link = '', script = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:type" content="website">
${logoUrl ? `<meta property="og:image" content="${escape(logoUrl)}">` : ''}
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main class="card" data-link="${escape(link)}">
  <div class="brand">${logoUrl ? `<img src="${escape(logoUrl)}" alt="">` : ''}<span>${escape(appName)}</span></div>
  ${body}
</main>
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body>
</html>`;

/**
 * invite       what previewInvite returned, or null when the code is unknown
 * code         the code as it appeared in the address
 * appName/logoUrl  from the branding settings
 * link         this page's own address, for the intent link's fallback
 * downloadUrl  the newest Android build (App Updates), or ''
 * androidPackage, nonce
 */
// The "get the app" buttons. `data-store` lets the script hide the other
// phone's store on a phone.
const storeButtons = ({ appName, appStoreUrl, playStoreUrl, downloadUrl }) =>
  [
    appStoreUrl
      ? `<a class="btn btn-secondary get" data-store="ios" href="${escape(appStoreUrl)}">Download on the App Store</a>`
      : '',
    playStoreUrl
      ? `<a class="btn btn-secondary get" data-store="android" href="${escape(playStoreUrl)}">Get it on Google Play</a>`
      : downloadUrl
        ? `<a class="btn btn-secondary get" data-store="android" href="${escape(downloadUrl)}">Get ${escape(appName)} for Android</a>`
        : '',
  ]
    .filter(Boolean)
    .join('\n    ');

// Runs in the page. Shows "Open in <app>" on a phone, hides the other phone's
// store button, and copies the invite link when a store button is tapped.
// Nothing from the invite is written into it: the link and the code are read
// from the page's own attributes.
const pageScript = `
(function () {
  var ua = navigator.userAgent || '';
  var android = /android/i.test(ua);
  var ios = /iphone|ipad|ipod/i.test(ua);
  var main = document.querySelector('main');
  var link = main.getAttribute('data-link') || location.href;
  var open = document.getElementById('open');
  if (open && (android || ios)) {
    if (ios) open.setAttribute('href', open.getAttribute('data-ios'));
    open.classList.remove('hidden');
  }
  var gets = document.querySelectorAll('.get');
  for (var i = 0; i < gets.length; i++) {
    var store = gets[i].getAttribute('data-store');
    if ((android && store === 'ios') || (ios && store === 'android')) gets[i].classList.add('hidden');
    gets[i].addEventListener('click', function () {
      try { if (navigator.clipboard) navigator.clipboard.writeText(link); } catch (e) {}
    });
  }
})();`;

const renderJoinPage = ({
  invite,
  code,
  appName,
  logoUrl,
  link,
  downloadUrl,
  appStoreUrl = '',
  playStoreUrl = '',
  androidPackage,
  nonce,
}) => {
  const stores = storeButtons({ appName, appStoreUrl, playStoreUrl, downloadUrl });
  if (!invite) {
    return shell({
      title: `Invite not found · ${appName}`,
      description: `This ${appName} invite link is not valid.`,
      appName,
      logoUrl,
      nonce,
      body: `
  <p class="eyebrow">Invite link</p>
  <h1>This invite isn’t valid</h1>
  <p class="meta">The link may be incomplete, or the group may have been deleted. Ask the person who sent it for a new one.</p>
  <div class="actions">${stores}</div>`,
      link,
      script: pageScript,
    });
  }

  const { group, invitedBy } = invite;
  const kind = GROUP_TYPE_LABEL[group.groupType] ?? GROUP_TYPE_LABEL.other;
  const members = plural(group.memberCount, 'member');
  const where = group.location ? ` · ${group.location}` : '';
  const title = `Join “${group.name}” on ${appName}`;
  const description = `${invitedBy ? `${invitedBy.name} invited you to` : 'You are invited to'} a ${kind} with ${members}.`;
  // Without the app, "Open" lands back here; with a store listing it lands in the store.
  const fallback = playStoreUrl || downloadUrl || link;
  const iosOpen = `splix://join/${encodeURIComponent(invite.code)}`;
  const openHref = intentLink({ code: invite.code, androidPackage, fallback });

  return shell({
    title,
    description,
    appName,
    logoUrl,
    nonce,
    body: `
  <p class="eyebrow">${escape(invitedBy ? `${invitedBy.name} invited you` : 'You are invited')}</p>
  <h1>${escape(group.name)}</h1>
  <p class="meta">${escape(`${members}${where}`)}</p>
  ${group.description ? `<p class="desc">${escape(group.description)}</p>` : ''}
  <div class="actions">
    <a id="open" class="btn btn-primary hidden" href="${escape(openHref)}" data-ios="${escape(iosOpen)}">Open in ${escape(appName)}</a>
    ${stores}
  </div>
  <p class="code">Or enter the code in the app:<b>${escape(invite.code)}</b></p>
  <p class="foot">New to ${escape(appName)}? Install it, sign up, then tap “Paste to join”: the invite link is copied for you when you tap a download button.</p>`,
    link,
    // "Open in" only means something on a phone, so it is only shown there.
    script: pageScript,
  });
};

module.exports = { renderJoinPage, intentLink, escape };
