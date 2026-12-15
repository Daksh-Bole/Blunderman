import Link from 'next/link';

export default function NotFound() {
  return (
    <section style={{ display: 'grid', gap: 16, padding: '64px 0' }}>
      <h1>Nothing on this square.</h1>
      <p>The page you asked for does not exist. Check the address, or start from the home page.</p>
      <p>
        <Link href="/">Go to the home page</Link>
      </p>
    </section>
  );
}
