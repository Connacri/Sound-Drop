import { Music } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ArtworkThumbProps {
  src: string | null;
  alt: string;
  sizeClass?: string;
}

export function ArtworkThumb({
  src,
  alt,
  sizeClass = 'h-24 w-24',
}: ArtworkThumbProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div
        aria-label={alt}
        className={`${sizeClass} flex shrink-0 items-center justify-center rounded-lg border border-[#E6E4DF] bg-gradient-to-br from-[#F2EFE9] to-[#E6E1D8] text-[#63605A]`}
      >
        <Music className="h-7 w-7" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`${sizeClass} shrink-0 rounded-lg border border-[#E6E4DF] object-cover`}
    />
  );
}
