const videoId = /^[\w-]{11}$/;

export function youtubeEmbed(value) {
  const input = value?.trim();
  if (!input) return null;
  let id = input;
  if (!videoId.test(id)) {
    try {
      const url = new URL(input);
      if (url.protocol !== "https:" || url.username || url.password)
        return null;
      const path = url.pathname.split("/");
      if (url.hostname === "youtu.be") id = path[1];
      else if (
        [
          "youtube.com",
          "www.youtube.com",
          "m.youtube.com",
          "www.youtube-nocookie.com",
        ].includes(url.hostname)
      ) {
        id =
          url.pathname === "/watch"
            ? url.searchParams.get("v")
            : ["live", "embed"].includes(path[1])
              ? path[2]
              : null;
      } else return null;
    } catch {
      return null;
    }
  }
  return id && videoId.test(id)
    ? `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1`
    : null;
}
