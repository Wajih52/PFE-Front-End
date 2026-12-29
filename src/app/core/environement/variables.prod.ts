const isBrowser = typeof window !== 'undefined';
const wsProto = isBrowser && window.location.protocol === 'https:' ? 'wss' : 'ws';
const wsHost = isBrowser ? window.location.host : 'localhost:8000';

export const variables = {
  wsUrl: `${wsProto}://${wsHost}/ws`,
  apiUrl: '/api', // Pour Docker avec Nginx
  apiImg: '/api',
};
