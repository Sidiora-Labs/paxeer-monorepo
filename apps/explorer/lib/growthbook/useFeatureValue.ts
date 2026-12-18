import { experiments, type GrowthBookFeatures } from './init';

const useFeatureValue = experiments?.useFeatureValue ?? ((name: string, fallback: string) => fallback);
const useGrowthBook = experiments?.useGrowthBook ?? (() => undefined);

export default function useGbFeatureValue<Name extends keyof GrowthBookFeatures>(
  name: Name,
  fallback: GrowthBookFeatures[Name],
): { value: string; isLoading: boolean } {
  const value = useFeatureValue(name, fallback);
  const growthBook = useGrowthBook();

  return { value, isLoading: !(growthBook?.ready ?? true) };
}
