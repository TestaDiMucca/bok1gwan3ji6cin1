import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ExhibitionPage } from '#pages/exhibition';
import '#styles/tokens.css';
import '#styles/base.css';

const root = document.getElementById('root');
if (!root) throw new Error('The app root is missing.');

createRoot(root).render(
  <StrictMode>
    <ExhibitionPage />
  </StrictMode>,
);
