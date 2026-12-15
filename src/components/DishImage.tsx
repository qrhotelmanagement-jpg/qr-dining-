import { useEffect, useState } from 'react';
import { Utensils } from 'lucide-react';
import { matchFoodPhoto } from '../utils/foodPhotos';

interface DishImageProps {
  src?: string | null;
  alt: string;
  categoryName?: string;
  className?: string;
}

export function DishImage({
  src,
  alt,
  categoryName,
  className = 'w-full h-full object-cover',
}: DishImageProps) {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const trimmedSrc = (src || '').trim();
  const fallbackPhoto = matchFoodPhoto(alt, categoryName);

  useEffect(() => {
    setPrimaryFailed(false);
    setFallbackFailed(false);
    setLoaded(false);
  }, [trimmedSrc, alt, categoryName]);

  const activeSrc = trimmedSrc && !primaryFailed ? trimmedSrc : fallbackPhoto;

  if (!activeSrc || fallbackFailed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F3F1EC] to-[#E6E0D4] text-stone-500 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Utensils className="w-7 h-7 opacity-60 mb-1.5" />
        <span className="text-[11px] font-medium px-3 text-center line-clamp-2">{alt}</span>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full overflow-hidden bg-stone-200/70">
      {!loaded ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-stone-200/80 via-stone-100/90 to-stone-200/80 animate-pulse"
        />
      ) : null}
      <img
        src={activeSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          if (trimmedSrc && !primaryFailed) {
            setPrimaryFailed(true);
          } else {
            setFallbackFailed(true);
          }
        }}
        className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}
