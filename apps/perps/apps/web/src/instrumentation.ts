const runtime = globalThis as typeof globalThis & {
  __placeStartup?: Promise<void>;
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function start() {
  const deadline = setTimeout(
    () => fail("Place table startup timed out"),
    8000,
  );
  try {
    const { placeService } = await import("./server/place");
    const service = placeService();
    await service.ready;
    if (service.mode !== "off") {
      const { monitorPlaceAge } = await import("./server/placeAge");
      monitorPlaceAge();
    }
  } catch (error) {
    fail(
      error instanceof Error &&
        /^(Place table |PLACE_MODE )/.test(error.message)
        ? error.message
        : "Place table startup failed",
    );
  } finally {
    clearTimeout(deadline);
  }
}

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await (runtime.__placeStartup ??= start());
  }
}
