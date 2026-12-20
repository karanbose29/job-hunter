import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

// The play icon next to a page title opens that page's tutorial in a pop-up, and closing it
// stops the video and puts focus back on the icon.
test("the tutorial icon opens a player that closes cleanly", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/profile");

  const icon = page.getByRole("button", { name: /Watch the tutorial/ });
  await icon.click();
  const dialog = page.getByRole("dialog", { name: "How your profile works" });
  await expect(dialog).toBeVisible();
  const video = dialog.locator("video");
  await expect(video).toHaveAttribute("src", "/tutorials/profile.mp4");

  // The full guide plays in the same pop-up.
  await dialog.getByRole("button", { name: /Watch the full guide/ }).click();
  const guide = page.getByRole("dialog", { name: "How Job Hunter works" });
  await expect(guide).toBeVisible();
  await expect(guide.locator("video")).toHaveAttribute("src", "/tutorials/guide.mp4");

  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(icon).toBeFocused();

  // Every page that has a tutorial serves its video.
  for (const file of ["guide", "mobile", "profile", "jobs", "extension", "hunt", "alerts", "track", "referrals", "menu"]) {
    const res = await page.request.head(`/tutorials/${file}.mp4`);
    expect(res.status(), file).toBe(200);
  }
});

// Videos skip the sign-in check, like images, so seeking needs no server call first.
test("tutorial videos are served without the sign-in check", async ({ request }) => {
  const res = await request.get("/tutorials/hunt.mp4", { headers: { Range: "bytes=0-1023" }, maxRedirects: 0 });
  expect(res.status()).toBe(206);
  expect(res.headers()["content-type"]).toBe("video/mp4");
});
