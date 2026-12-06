/** Full-page navigation, e.g. to the single sign-on provider. A module of its own so that tests can replace it. */
export const browser = {
  assign(url: string): void {
    window.location.assign(url);
  },
};
