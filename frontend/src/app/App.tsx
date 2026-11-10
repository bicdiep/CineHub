import { useEffect, useState } from 'react';

type HealthResponse = {
  data: { status: string };
};

export function App() {
  const [apiStatus, setApiStatus] = useState('Checking');

  useEffect(() => {
    let active = true;

    fetch(`${import.meta.env.VITE_API_BASE_URL ?? '/api/v1'}/health`)
      .then((response) => {
        if (!response.ok) throw new Error('API request failed');
        return response.json() as Promise<HealthResponse>;
      })
      .then(({ data }) => {
        if (active) setApiStatus(data.status);
      })
      .catch(() => {
        if (active) setApiStatus('Unavailable');
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="CineHub home">
          CINE<span>HUB</span>
        </a>
        <span className="topbar-label">Cinema, connected</span>
      </header>

      <section className="hero" aria-labelledby="welcome-title">
        <p className="eyebrow">Your next movie night starts here</p>
        <h1 id="welcome-title">
          A little more <span>cinema.</span>
        </h1>
        <p className="intro">
          CineHub brings movie discovery, showtimes, and ticket booking together.
        </p>
        <div className="status-card" role="status">
          <span className={`status-dot ${apiStatus === 'ok' ? 'is-online' : ''}`} />
          <span>API status: {apiStatus}</span>
        </div>
      </section>
      <footer>Project skeleton · CineHub</footer>
    </main>
  );
}
