import type { DietType } from '../utils/dishMetadata';

export function DietaryMark({
  diet,
  size = 'sm',
}: {
  diet: DietType;
  size?: 'xs' | 'sm';
}) {
  const isVeg = diet === 'veg';
  const boxClass = size === 'xs' ? 'w-3.5 h-3.5 rounded-[3px]' : 'w-4 h-4 rounded-[4px]';

  return (
    <span
      title={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
      aria-label={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
      className={`inline-flex items-center justify-center border shrink-0 bg-white ${boxClass} ${
        isVeg ? 'border-emerald-700' : 'border-red-700'
      }`}
    >
      {isVeg ? (
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-700" />
      ) : (
        <span
          className="w-0 h-0 border-l-[3.5px] border-r-[3.5px] border-b-[6px] border-l-transparent border-r-transparent border-b-red-700"
        />
      )}
    </span>
  );
}
