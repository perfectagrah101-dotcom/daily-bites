// Shows the logo full-screen once per visit (the splash screen), then
// fades into the page. Loaded in <head> so it runs before the first paint.
(function () {
  var root = document.documentElement;
  try {
    if (sessionStorage.getItem('dbs.splash')) return;
    sessionStorage.setItem('dbs.splash', '1');
  } catch (error) {
    return; // Storage blocked: skip the splash rather than show it on every page.
  }
  root.classList.add('splash-on');

  function done() {
    root.classList.remove('splash-on');
  }
  // CSS fades it out by itself; this tidies up and lets a tap skip it.
  setTimeout(done, 2600);
  document.addEventListener('DOMContentLoaded', function () {
    var splash = document.querySelector('.splash');
    if (!splash) return done();
    splash.addEventListener('click', done);
    splash.addEventListener('animationend', function (event) {
      if (event.animationName === 'splash-out') done();
    });
  });
})();
