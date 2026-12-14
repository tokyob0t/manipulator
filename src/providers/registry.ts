import type { ProviderId } from "../shared/types";
import { GenericProvider } from "./generic";
import { SpotifyProvider, isSpotifyUrl } from "./spotify";
import { YouTubeProvider, isYouTubeUrl } from "./youtube";
import type { Provider } from "./types";

const youtube = new YouTubeProvider();
const spotify = new SpotifyProvider();
const generic = new GenericProvider();

export function providerForUrl(url: string): Provider {
  if (isYouTubeUrl(url)) return youtube;
  if (isSpotifyUrl(url)) return spotify;
  return generic;
}

export function providerForId(id: ProviderId): Provider {
  switch (id) {
    case "youtube":
      return youtube;
    case "spotify":
      return spotify;
    default:
      return generic;
  }
}

export { youtube as youtubeProvider };
