function buildResetPasswordUrl(frontendUrl, token) {
  return `${frontendUrl.replace(/\/+$/, '')}/reset-password/${encodeURIComponent(token)}`;
}

module.exports = { buildResetPasswordUrl };
