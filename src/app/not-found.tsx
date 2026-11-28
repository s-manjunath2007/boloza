import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container page">
      <div className="panel empty">
        <h1 style={{ fontSize: "var(--fs-h2)", marginBottom: 8 }}>Page not found</h1>
        <p>The page you&rsquo;re looking for doesn&rsquo;t exist.</p>
        <Link className="btn btn-primary" href="/">Report a problem</Link>
      </div>
    </div>
  );
}
