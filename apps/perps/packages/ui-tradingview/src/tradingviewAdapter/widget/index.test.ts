import { withoutVolumeStudies } from "./index";

describe("withoutVolumeStudies", () => {
  it("removes saved volume studies while keeping other drawings", () => {
    const result = withoutVolumeStudies({
      charts: [
        {
          panes: [
            {
              sources: [
                { type: "MainSeries", id: "series" },
                { type: "Study", id: "volume", state: { name: "Volume" } },
                {
                  type: "Study",
                  id: "rsi",
                  state: { name: "Relative Strength Index" },
                },
              ],
            },
          ],
        },
      ],
    });

    expect(
      result.charts[0].panes[0].sources.map((source: any) => source.id),
    ).toEqual(["series", "rsi"]);
  });
});
