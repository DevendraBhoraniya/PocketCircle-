import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/cal-sans'
import './index.css'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { RouterProvider } from 'react-router-dom'
import router from './Routes.tsx'
import { AuthProvider } from './context/AuthProvider'
import { ToastProvider } from './context/ToastContext'
import ErrorBoundary from './components/ErrorBoundary'

async function bootstrap() {
  let googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
  if (!googleClientId) {
    try {
      const apiBase = import.meta.env.VITE_API_URL || "";
      const res = await fetch(`${apiBase}/api/public-config`);
      if (res.ok) {
        const data = await res.json();
        googleClientId = data.google_client_id || "";
      }
    } catch {
      // Non-fatal: app still mounts for email/OTP fallback
    }
  }

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <GoogleOAuthProvider clientId={googleClientId}>
          <ToastProvider>
            <AuthProvider>
              <RouterProvider router={router} />
            </AuthProvider>
          </ToastProvider>
        </GoogleOAuthProvider>
      </ErrorBoundary>
    </StrictMode>
  );
}

bootstrap();

