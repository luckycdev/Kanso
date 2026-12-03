import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource-variable/inter';
import '@fontsource-variable/nunito';
import '@fontsource-variable/lora';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/comic-neue/400.css';
import '@fontsource/comic-neue/700.css';
import './styles.css';

// Ctrl/Cmd+S never tries to download the page. In a note it saves right away.
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    window.dispatchEvent(new Event('kanso-save'));
  }
});

createRoot(document.getElementById('root')).render(<App />);
