import { mount } from 'svelte';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/darker-grotesque/700.css';
import '@fontsource/darker-grotesque/800.css';
import '@fontsource/darker-grotesque/900.css';
import App from './App.svelte';
import './index.css';
import { installTauriDesktopHandlers } from './utils/tauriDesktop';

installTauriDesktopHandlers();

const target = document.getElementById('root');
if (target) {
  target.innerHTML = '';
  mount(App, { target });
}
