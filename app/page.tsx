"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";

const Editor = dynamic(() => import("../components/Editor"), { ssr: false });

export default function Page() {
  const now = useMemo(() => new Date().toISOString(), []);
  return (
    <main className="container">
      <header className="header">
        <h1>Packshot: Niewidoczny manekin (T-shirt)</h1>
        <p className="sub">Wgraj prz?d koszulki i wygeneruj packshot.</p>
      </header>
      <Editor key={now} />
      <footer className="footer">? {new Date().getFullYear()} Ghost Packshot</footer>
    </main>
  );
}
