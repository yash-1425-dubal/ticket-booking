const configuredSocketUrl = process.env.NEXT_PUBLIC_WS_URL?.trim();

export const SOCKET_URL = (configuredSocketUrl || (
  process.env.NODE_ENV === 'development' ? 'http://localhost:4000' : ''
)).replace(/\/+$/, '');
