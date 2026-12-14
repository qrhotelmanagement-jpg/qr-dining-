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

  const trimmedSrc = (src || '').trim();
  const fallbackPhoto = matchFoodPhoto(alt, categoryName);

  useEffect(() => {
    setPrimaryFailed(false);
    setFallbackFailed(false);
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
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (trimmedSrc && !primaryFailed) {
          setPrimaryFailed(true);
        } else {
          setFallbackFailed(true);
        }
      }}
      className={className}
    />
  );
}
