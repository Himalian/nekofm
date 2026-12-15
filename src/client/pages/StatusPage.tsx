import NowPlaying from '../components/NowPlaying';
import ScrobbleHistory from '../components/ScrobbleHistory';

export default function StatusPage() {
  return (
    <div className="flex flex-col gap-8">
      <NowPlaying />
      <ScrobbleHistory />
    </div>
  );
}
