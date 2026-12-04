import type { FollowSeasonResult } from "@emby-task-center/contracts/follow";
import { render, screen } from "@testing-library/vue";
import { expect, it } from "vitest";
import FollowSeasonRow from "./FollowSeasonRow.vue";

const season: FollowSeasonResult = {
  seasonNumber: 1,
  name: "魔幻猪猡纪",
  status: "catalog_complete",
  aired: 1,
  owned: 1,
  catalogEpisodes: 20,
  catalogOwned: 20,
  missing: [],
  nextEpisode: null,
  reviewReasons: ["tmdb_missing_air_dates", "emby_numbers_outside_catalog"],
  outsideCatalogCount: 20,
};

it("leads with verified catalogue coverage while explaining gaps in broadcast metadata", () => {
  const { container } = render(FollowSeasonRow, { props: { season } });

  expect(screen.getByText("目录已齐")).toBeVisible();
  expect(screen.getByText("目录 20 集 · 已核对入库 20 集")).toBeVisible();
  const progress = container.querySelector("progress");
  expect(progress).toBeVisible();
  expect(progress).toHaveAttribute("max", "20");
  expect(progress).toHaveAttribute("value", "20");
  expect(screen.getByText("TMDB 部分分集缺少播出日期")).toBeVisible();
  expect(screen.getByText("Emby 另有 20 个集号超出 TMDB 目录")).toBeVisible();
  expect(screen.queryByText(/待核验|已播 1 集|缺 E\d/)).not.toBeInTheDocument();
});

it("keeps the count of extra episode numbers visible after the dates become available", () => {
  const complete: FollowSeasonResult = {
    ...season,
    status: "complete",
    aired: 20,
    owned: 20,
    reviewReasons: undefined,
  };
  render(FollowSeasonRow, { props: { season: complete } });

  expect(screen.getByText("已播已齐")).toBeVisible();
  expect(screen.getByText("已播 20 集 · 已入库 20 集")).toBeVisible();
  expect(screen.getByText("Emby 另有 20 个集号超出 TMDB 目录")).toBeVisible();
  expect(screen.queryByText(/缺少播出日期|待核验/)).not.toBeInTheDocument();
});

it("uses aired episodes for a verified gap and leaves an unresolved season without a progress bar", async () => {
  const missing: FollowSeasonResult = { ...season, status: "missing", aired: 4, owned: 3, missing: [4] };
  const { container, rerender } = render(FollowSeasonRow, { props: { season: missing } });

  expect(container.querySelector("progress")).toHaveAttribute("max", "4");
  expect(container.querySelector("progress")).toHaveAttribute("value", "3");

  await rerender({ season: { ...season, status: "pending" } });
  expect(container.querySelector("progress")).not.toBeInTheDocument();

  await rerender({ season: { ...season, catalogEpisodes: undefined } });
  expect(container.querySelector("progress")).not.toBeInTheDocument();
});

it("treats undated catalogue episodes separately while showing progress for confirmed aired episodes", async () => {
  const undated: FollowSeasonResult = {
    ...season,
    status: "pending",
    aired: 288,
    owned: 288,
    catalogEpisodes: 338,
    catalogOwned: 288,
    outsideCatalogCount: undefined,
    reviewReasons: ["tmdb_missing_air_dates"],
  };
  const { container, rerender } = render(FollowSeasonRow, { props: { season: undated } });

  expect(screen.getByText("已播已齐")).toBeVisible();
  expect(screen.getByText("已播 288/288 集已入库")).toBeVisible();
  expect(screen.getByText("目录 338 集 · 已核对入库 288 集")).toBeVisible();
  expect(container.querySelector("progress")).toHaveAttribute("max", "288");
  expect(container.querySelector("progress")).toHaveAttribute("value", "288");
  expect(screen.queryByText("待核验")).not.toBeInTheDocument();

  await rerender({ season: { ...undated, aired: 0, owned: 0 } });
  expect(screen.getByText("播出日期未知")).toBeVisible();
  expect(screen.queryByText("已播已齐")).not.toBeInTheDocument();
  expect(container.querySelector("progress")).not.toBeInTheDocument();
});

it("shows a published premiere date for a season whose episodes do not have numbers yet", () => {
  render(FollowSeasonRow, {
    props: {
      season: {
        seasonNumber: 8,
        name: "第八季",
        status: "upcoming",
        aired: 0,
        owned: 0,
        missing: [],
        nextEpisode: null,
        premiereDate: "2027-01-23",
      },
    },
  });

  expect(screen.getByText("预计开播 2027-01-23")).toHaveAttribute("datetime", "2027-01-23");
  expect(screen.queryByText(/E01|分集明细/)).not.toBeInTheDocument();
});
