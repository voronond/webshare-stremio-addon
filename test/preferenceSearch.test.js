const { searchStreams } = require("../src/streams");
const needle = require("needle");
jest.mock("needle");

const file = (ident, name, size = "1000000000", votes = "1") => ({
  name: "file",
  children: [
    { name: "ident", value: ident },
    { name: "name", value: name },
    { name: "size", value: size },
    { name: "positive_votes", value: votes },
    { name: "negative_votes", value: "0" },
  ],
});
const info = {
  name: "Miracle Man",
  originalName: "Miracle Man",
  year: "2024",
  type: "movie",
};
const respond = (files) =>
  needle.mockImplementation(() => ({
    statusCode: 200,
    body: { children: [{ name: "status", value: "OK" }, ...files] },
  }));

test("saved language preference changes the first relevant stream while retaining fallback languages", async () => {
  respond([
    file("english", "Miracle.Man.2024.1080p.EN.mkv", "1000000000", "100"),
    file(
      "subtitles",
      "Miracle.Man.2024.1080p.EN.CZ.titulky.mkv",
      "1000000000",
      "90",
    ),
    file("czech", "Miracle.Man.2024.1080p.CZ.mkv"),
    file("unknown", "Miracle.Man.2024.1080p.mkv", "1000000000", "0"),
  ]);
  const original = await searchStreams(info, "token");
  const explicitDefaults = await searchStreams(info, "token", {});
  expect(explicitDefaults.map((stream) => stream.ident)).toEqual(
    original.map((stream) => stream.ident),
  );
  expect(original[0].ident).toBe("english");
  const preferred = await searchStreams(info, "token", {
    preferredLanguage: "CZ",
  });
  expect(preferred.map((stream) => stream.ident)).toEqual([
    "czech",
    "english",
    "subtitles",
    "unknown",
  ]);
});

test("resolution and size preferences rank similar streams and retain fallbacks and unknown metadata", async () => {
  respond([
    file("boundary", "Miracle.Man.2024.1080p.CZ.mkv", "1250000000"),
    file("too-large", "Miracle.Man.2024.1080p.CZ.mkv", "1250000001", "100"),
    file("too-high", "Miracle.Man.2024.2160p.CZ.mkv", "1000000000", "90"),
    file("unknown-resolution", "Miracle Man (2024) CZ.mkv"),
  ]);
  const original = await searchStreams(info, "token");
  expect(original[0].ident).toBe("too-large");
  expect(
    await searchStreams(info, "token", {
      maxResolution: "any",
      maxFileSizeGb: "",
    }),
  ).toEqual(original);
  const streams = await searchStreams(info, "token", {
    maxResolution: "1080p",
    maxFileSizeGb: 1.25,
  });
  expect(streams.map((stream) => stream.ident)).toEqual([
    "boundary",
    "unknown-resolution",
    "too-large",
    "too-high",
  ]);
  expect(streams).toEqual(expect.arrayContaining(original));
});

test.each([
  [{ maxResolution: "1080p" }, "Miracle.Man.2024.2160p.CZ.mkv", "1000000000"],
  [{ maxFileSizeGb: 1.25 }, "Miracle.Man.2024.1080p.CZ.mkv", "1250000001"],
  [
    { maxResolution: "1080p", maxFileSizeGb: 1.25 },
    "Miracle.Man.2024.2160p.CZ.mkv",
    "2000000000",
  ],
])(
  "keeps the only stream when it exceeds preferences %p",
  async (preferences, name, size) => {
    respond([file("fallback", name, size)]);
    expect(
      (await searchStreams(info, "token", preferences)).map(
        (stream) => stream.ident,
      ),
    ).toEqual(["fallback"]);
  },
);

test("quality preferences do not promote a weak title over a strong match", async () => {
  respond([
    file("strong", "Miracle.Man.2024.2160p.EN.mkv", "2000000000"),
    file(
      "weak",
      "An.Extremely.Long.Different.Title.Miracle.Man.2024.720p.CZ.mkv",
    ),
  ]);
  const streams = await searchStreams(info, "token", {
    maxResolution: "720p",
    maxFileSizeGb: 1,
  });
  expect(streams.map((stream) => stream.ident)).toEqual(["strong", "weak"]);
  expect(streams[0].strongMatch).toBe(true);
  expect(streams[1].strongMatch).toBe(false);
});

test("quality preferences precede language preference among equally relevant matches", async () => {
  respond([
    file("large-czech", "Miracle.Man.2024.2160p.CZ.mkv", "2000000000", "100"),
    file("english", "Miracle.Man.2024.720p.EN.mkv", "1000000000", "90"),
    file("czech", "Miracle.Man.2024.720p.CZ.mkv"),
  ]);
  const streams = await searchStreams(info, "token", {
    preferredLanguage: "CZ",
    maxResolution: "720p",
    maxFileSizeGb: 1,
  });
  expect(streams.map((stream) => stream.ident)).toEqual([
    "czech",
    "english",
    "large-czech",
  ]);
});

test("quality preferences retain playable fallbacks and exclude unavailable files", async () => {
  const removed = file("removed", "Miracle.Man.2024.720p.CZ.mkv");
  removed.children.push({ name: "removed", value: "1" });
  respond([
    removed,
    file("fallback", "Miracle.Man.2024.2160p.CZ.mkv", "2000000000"),
    file("wrong-year", "Miracle.Man.2022.720p.CZ.mkv"),
    file("wrong-title", "Completely.Different.2024.720p.CZ.mkv"),
  ]);
  expect(
    (
      await searchStreams(info, "token", {
        maxResolution: "720p",
        maxFileSizeGb: 1,
      })
    ).map((stream) => stream.ident),
  ).toEqual(["fallback"]);
});

test("preferences preserve upstream movie-year tolerance and exact episode filtering", async () => {
  respond([
    file("correct", "Miracle.Man.2024.1080p.CZ.mkv"),
    file("wrong-year", "Miracle.Man.2022.1080p.CZ.mkv"),
    file("regional-year", "Miracle.Man.2023.1080p.CZ.mkv"),
  ]);
  expect(
    (await searchStreams(info, "token", { preferredLanguage: "CZ" })).map(
      (stream) => stream.ident,
    ),
  ).toEqual(["correct", "regional-year"]);
  respond([
    file("correct", "Miracle.Man.S01E02.1080p.CZ.mkv"),
    file("wrong-episode", "Miracle.Man.S01E03.1080p.CZ.mkv"),
    file("wrong-season", "Miracle.Man.S02E02.1080p.CZ.mkv"),
  ]);
  const streams = await searchStreams(
    { ...info, type: "series", series: "1", episode: "2" },
    "token",
    { preferredLanguage: "CZ", maxResolution: "720p", maxFileSizeGb: 0.1 },
  );
  expect(streams.map((stream) => stream.ident)).toEqual(["correct"]);
});
