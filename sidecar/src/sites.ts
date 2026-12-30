/** How a website is called: by its host, and with `http://` when it isn't a safe connection. */
export const siteName = (origin: string) => origin.replace(/^https:\/\//, "");
