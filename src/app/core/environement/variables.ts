const isBrowser = typeof window !== 'undefined';
const host = isBrowser ? window.location.hostname : 'localhost';
const isHttps = isBrowser && window.location.protocol === 'https:';
const httpProto = isHttps ? 'https' : 'http';
const wsProto = isHttps ? 'wss' : 'ws';

export const variables = {
  wsUrl: `${wsProto}://${host}:8080/ws`,
  apiUrl: `${httpProto}://${host}:8080/api`,
  apiImg: `${httpProto}://${host}:8080`,
};
