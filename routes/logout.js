const { stopBot, status } = require('../services/bot');

function registerLogoutRoute(app) {
  app.post('/auth/logout', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const uid = req.cookies.uid;
    res.clearCookie('uid');
    res.clearCookie('oauth_state', { path: '/' }); // Очищаем oauth_state при выходе
    res.clearCookie('oauth_pkce_verifier', { path: '/' });
    res.cookie('force_login', '1', { httpOnly: true, sameSite: 'lax' });
    try {
      if (uid) {
        const st = status(String(uid));
        if (st.running) {
          try { await stopBot(String(uid)); } catch(_) {}
        }
      }
    } catch(_) {}
    res.status(200).send('ok');
  });
}

module.exports = { registerLogoutRoute };


