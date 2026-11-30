import '@fontsource-variable/ibm-plex-sans/index.css'; // text: a utility face, not the default Inter
import '@fontsource/ibm-plex-mono/400.css'; // IDs like inc-0007 and M-0830
import '@fontsource/ibm-plex-mono/500.css';
import 'leaflet/dist/leaflet.css'; // Leaflet's own styles: without this the map tiles scatter
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './app.css';
import App from './App.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing from index.html');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
