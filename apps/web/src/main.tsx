import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/big-shoulders-display';
import '@fontsource-variable/hanken-grotesk';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './app/App';
import { unlockAudioOnFirstGesture } from './services/audio-core';
import { installMouseDragScroll } from './services/mouse-drag-scroll';

unlockAudioOnFirstGesture();
installMouseDragScroll();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
