import { adsConfig } from "./ads-config.js";

const missingRequirements = () => {
  const missing = [];
  if (!adsConfig.accountHolderEligible) missing.push("eligible adult account holder");
  if (!adsConfig.siteApproved) missing.push("AdSense site approval");
  if (!adsConfig.privacyMessagingConfigured) {
    missing.push("Google Privacy & Messaging consent setup");
  }
  if (!/^ca-pub-\d{16}$/.test(adsConfig.publisherId)) {
    missing.push("valid AdSense publisher ID");
  }
  return missing;
};

const isProductionDomain = () =>
  window.location.protocol === "https:" &&
  ["www.parshwa.blog", "parshwa.blog"].includes(window.location.hostname);

const verifyAdsTxt = async () => {
  const publisherId = adsConfig.publisherId.replace(/^ca-/, "");
  const expectedSeller = new RegExp(
    `^\\s*google\\.com\\s*,\\s*${publisherId}\\s*,\\s*DIRECT\\s*,\\s*f08c47fec0942fa0\\s*$`,
    "m"
  );

  try {
    const response = await fetch(new URL("/ads.txt", window.location.origin), {
      cache: "no-store",
    });
    if (!response.ok) {
      console.warn("Google ads are disabled: /ads.txt could not be verified.");
      return false;
    }

    const content = await response.text();
    if (!expectedSeller.test(content)) {
      console.warn(
        "Google ads are disabled: /ads.txt does not contain this publisher's authorized Google seller line."
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error("Google ads are disabled: /ads.txt verification failed.", error);
    return false;
  }
};

const addAdScript = () => {
  if (document.querySelector("script[data-google-adsense]")) return;

  const script = document.createElement("script");
  script.async = true;
  script.crossOrigin = "anonymous";
  script.dataset.googleAdsense = "true";
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${adsConfig.publisherId}`;
  script.addEventListener("error", () => {
    console.error("Google AdSense failed to load.");
  });
  document.head.appendChild(script);
};

const createPreviewCreative = () => {
  const card = document.createElement("article");
  card.className = "ad-preview-creative";
  card.setAttribute("aria-label", "Sample ad preview, not a real advertisement");

  const badge = document.createElement("span");
  badge.className = "ad-preview-badge";
  badge.textContent = "Test ad preview · not Google-served";

  const content = document.createElement("div");
  content.className = "ad-preview-content";

  const mark = document.createElement("span");
  mark.className = "ad-preview-mark";
  mark.textContent = "AD";

  const copy = document.createElement("div");
  copy.className = "ad-preview-copy";

  const advertiser = document.createElement("strong");
  advertiser.textContent = "Example advertiser";

  const headline = document.createElement("h3");
  headline.textContent = "Sample ad headline";

  const description = document.createElement("p");
  description.textContent =
    "This sample shows the size and position of a responsive display ad.";

  const action = document.createElement("span");
  action.className = "ad-preview-action";
  action.textContent = "Sample action";

  copy.append(advertiser, headline, description);
  content.append(mark, copy, action);
  card.append(badge, content);
  return card;
};

const renderAdPreview = (placements) => {
  placements.forEach((placement) => {
    const target = placement.querySelector("[data-google-ad-target]");
    if (!target) return;

    target.replaceChildren(createPreviewCreative());
    placement.classList.add("ad-unit-preview");
    placement.hidden = false;
  });
};

export async function initializeGoogleAds() {
  const placements = [...document.querySelectorAll("[data-google-ad]")];
  if (!placements.length) return;

  if (new URLSearchParams(window.location.search).get("adPreview") === "1") {
    renderAdPreview(placements);
    return;
  }

  if (!adsConfig.enabled) return;

  const missing = missingRequirements();
  if (missing.length) {
    console.warn(
      `Google ads are disabled until these requirements are complete: ${missing.join(", ")}.`
    );
    return;
  }

  if (!isProductionDomain()) {
    console.info("Google ads are disabled outside the production domain.");
    return;
  }

  const readyPlacements = placements
    .map((placement) => ({
      placement,
      slotId: adsConfig.slots[placement.dataset.googleAd],
      target: placement.querySelector("[data-google-ad-target]"),
    }))
    .filter(
      ({ slotId, target }) =>
        /^\d+$/.test(slotId || "") && target instanceof HTMLElement
    );

  if (readyPlacements.length !== placements.length) {
    console.warn("Google ads are disabled for placements without valid ad-unit IDs.");
  }
  if (!readyPlacements.length || !(await verifyAdsTxt())) return;

  addAdScript();
  readyPlacements.forEach(({ placement, slotId, target }) => {
    const ad = document.createElement("ins");
    ad.className = "adsbygoogle";
    ad.style.display = "block";
    ad.dataset.adClient = adsConfig.publisherId;
    ad.dataset.adSlot = slotId;
    ad.dataset.adFormat = "auto";
    ad.dataset.fullWidthResponsive = "true";
    target.appendChild(ad);
    placement.hidden = false;
    window.adsbygoogle = window.adsbygoogle || [];
    window.adsbygoogle.push({});
  });
}
