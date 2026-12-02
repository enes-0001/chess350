import { useNavigate } from 'react-router';

export function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="card">
      <h1>Page not found</h1>
      <button type="button" onClick={() => void navigate('/')}>
        Back home
      </button>
    </div>
  );
}
