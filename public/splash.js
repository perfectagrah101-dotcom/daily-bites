// Shows the logo full-screen (the splash screen) when someone opens the
// site and every time they refresh a page, then fades into the page.
// Clicking from page to page inside the site skips it.
// Loaded in <head> so it runs before the first paint.
(function () {
  var root = document.documentElement;
  var navigation = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || null;
  var reloaded = navigation ? navigation.type === 'reload' : performance.navigation && performance.navigation.type === 1;
  var seen = false;
  try {
    seen = Boolean(sessionStorage.getItem('dbs.splash'));
    sessionStorage.setItem('dbs.splash', '1');
  } catch (error) {
    seen = false;
  }
  if (seen && !reloaded) return;
  root.classList.add('splash-on');

  function done() {
    root.classList.remove('splash-on');
  }
  // CSS fades it out by itself; this tidies up and lets a tap skip it.
  setTimeout(done, 3200);
  document.addEventListener('DOMContentLoaded', function () {
    var splash = document.querySelector('.splash');
    if (!splash) return done();
    splash.addEventListener('click', done);
    splash.addEventListener('animationend', function (event) {
      if (event.animationName === 'splash-out') done();
    });
  });
})();
