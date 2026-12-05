import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted fonts: the site must work offline (docs/09). One family covers both scripts.
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/devanagari-600.css';
import './tokens.css';
import './app.css';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing the #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
