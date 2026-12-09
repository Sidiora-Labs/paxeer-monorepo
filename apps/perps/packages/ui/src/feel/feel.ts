/*
  Sound and haptic feedback engine, loaded on idle by loadFeel() in ./index.
  This first version keeps the switches and plays nothing; the cues follow.
*/
import type { CueName, FeelStorage } from "./index";

export function createFeel(storage?: FeelStorage) {
  let sound = storage?.get("sound") ?? true;
  let haptics = storage?.get("haptics") ?? true;
  return {
    cue(_name: CueName): void {},
    setSound(on: boolean): void {
      sound = on;
      storage?.set("sound", on);
    },
    setHaptics(on: boolean): void {
      haptics = on;
      storage?.set("haptics", on);
    },
    isSoundOn: (): boolean => sound,
    isHapticsOn: (): boolean => haptics,
    unlock(): void {},
  };
}
