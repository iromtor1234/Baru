/* =========================================================
   Hakis Forest - main.js
   Video opsional, transisi halaman, animasi muncul, hitung angka,
   teks mengetik, efek miring kartu, cahaya kursor, dan pop up.
   ========================================================= */

(function () {
  "use strict";

  document.documentElement.classList.add("js");

  /* Video opsional: kalau forest.mp4 ada, tampil di atas canvas */
  function initVideo() {
    var video = document.querySelector(".forest__video");
    if (!video) return;
    video.addEventListener("playing", function () { document.body.classList.add("has-video"); });

    function showFailure() {
      if (document.body.classList.contains("has-video") || document.querySelector(".toast")) return;
      var toast = document.createElement("div");
      toast.className = "toast";
      toast.textContent = "Video hutan belum termuat (diblokir atau offline). Simpan videonya sebagai assets/forest.mp4 lalu buka lewat hosting.";
      document.body.appendChild(toast);
      setTimeout(function () { toast.remove(); }, 9000);
    }

    var sources = video.querySelectorAll("source");
    if (sources.length) sources[sources.length - 1].addEventListener("error", showFailure);
    video.addEventListener("error", showFailure);

    // Beberapa browser menahan autoplay: mulai putar saat pengunjung pertama kali menyentuh halaman
    var attempt = video.play();
    if (attempt && attempt.catch) {
      attempt.catch(function () {
        document.addEventListener("pointerdown", function () { video.play(); }, { once: true });
      });
    }
  }

  /* Transisi halus antar halaman */
  function initTransitions() {
    document.querySelectorAll("a[href$='.html']").forEach(function (link) {
      link.addEventListener("click", function (e) {
        if (e.metaKey || e.ctrlKey || link.target === "_blank") return;
        e.preventDefault();
        document.body.classList.add("leaving");
        setTimeout(function () { window.location.href = link.href; }, 600);
      });
    });
    window.addEventListener("pageshow", function () { document.body.classList.remove("leaving"); });
  }

  /* Judul dipecah per kata agar muncul bergantian */
  function initSplitTitles() {
    document.querySelectorAll(".block__title").forEach(function (title) {
      var words = title.textContent.trim().split(/\s+/);
      title.setAttribute("aria-label", title.textContent.trim());
      title.innerHTML = words.map(function (word, i) {
        return '<span class="w" aria-hidden="true"><span style="--i:' + i + '">' + word + "</span></span>";
      }).join(" ");
    });
  }

  /* Posisi scroll dipakai untuk efek parallax video dan hero */
  function initScrollVar() {
    window.addEventListener("scroll", function () {
      document.documentElement.style.setProperty("--sy", window.scrollY);
    }, { passive: true });
  }

  /* Elemen muncul saat di-scroll, dan angka menghitung naik */
  function countUp(el) {
    var target = Number(el.dataset.count), start = performance.now();
    (function tick(now) {
      var p = Math.min((now - start) / 1400, 1);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    })(start);
  }

  function initReveal() {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        if (entry.target.dataset.count) countUp(entry.target);
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.2 });
    document.querySelectorAll(".reveal, [data-count], .block__title").forEach(function (el) { observer.observe(el); });
  }

  /* Teks mengetik bergantian */
  function initTyped() {
    var el = document.querySelector("[data-typed]");
    if (!el) return;
    var words = el.dataset.typed.split("|"), w = 0, c = 0, deleting = false;
    (function type() {
      var word = words[w];
      c += deleting ? -1 : 1;
      el.textContent = word.slice(0, c);
      var delay = deleting ? 45 : 95;
      if (!deleting && c === word.length) { deleting = true; delay = 1400; }
      else if (deleting && c === 0) { deleting = false; w = (w + 1) % words.length; delay = 350; }
      setTimeout(type, delay);
    })();
  }

  /* Kartu miring mengikuti kursor, dan cahaya mengikuti kursor */
  function initPointerEffects() {
    document.querySelectorAll(".panel").forEach(function (card) {
      card.addEventListener("pointermove", function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty("--mx", e.clientX - r.left + "px");
        card.style.setProperty("--my", e.clientY - r.top + "px");
        card.style.setProperty("--ry", ((e.clientX - r.left) / r.width - 0.5) * 10 + "deg");
        card.style.setProperty("--rx", (0.5 - (e.clientY - r.top) / r.height) * 10 + "deg");
      });
      card.addEventListener("pointerleave", function () {
        card.style.setProperty("--rx", "0deg");
        card.style.setProperty("--ry", "0deg");
      });
    });
    window.addEventListener("pointermove", function (e) {
      document.documentElement.style.setProperty("--gx", e.clientX + "px");
      document.documentElement.style.setProperty("--gy", e.clientY + "px");
    });
  }

  /* Garis kemajuan scroll di atas layar */
  function initProgress() {
    var bar = document.createElement("div");
    bar.className = "progress";
    document.body.appendChild(bar);
    window.addEventListener("scroll", function () {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.setProperty("--p", max > 0 ? window.scrollY / max : 0);
    }, { passive: true });
  }

  /* Jam WIB dan pilihan suasana (Pagi, Senja, Malam) */
  function initTopbar() {
    var clock = document.querySelector("[data-clock]");
    function tick() {
      if (clock) clock.textContent = new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }).replace(".", ":");
    }
    tick();
    setInterval(tick, 20000);

    var moods = ["Pagi", "Senja", "Malam"], button = document.querySelector("[data-mood]");
    var current = "Pagi";
    try { current = localStorage.getItem("hakis-mood") || "Pagi"; } catch (e) { /* abaikan */ }
    function apply() {
      document.body.dataset.mood = current;
      if (button) button.textContent = current;
    }
    apply();
    if (button) button.addEventListener("click", function () {
      current = moods[(moods.indexOf(current) + 1) % moods.length];
      apply();
      try { localStorage.setItem("hakis-mood", current); } catch (e) { /* abaikan */ }
    });
  }

  /* Kursor cincin dan tombol magnetik */
  function initCursor() {
    var ring = document.querySelector(".cursor");
    if (!ring || window.matchMedia("(pointer: coarse)").matches) return;
    var x = 0, y = 0, tx = 0, ty = 0;
    window.addEventListener("pointermove", function (e) { tx = e.clientX; ty = e.clientY; ring.classList.add("on"); });
    (function loop() {
      x += (tx - x) * 0.18; y += (ty - y) * 0.18;
      ring.style.transform = "translate3d(" + x + "px," + y + "px,0)";
      requestAnimationFrame(loop);
    })();
    document.addEventListener("pointerover", function (e) {
      ring.classList.toggle("big", !!e.target.closest("a, button, .card"));
    });
    document.querySelectorAll(".btn").forEach(function (btn) {
      btn.addEventListener("pointermove", function (e) {
        var r = btn.getBoundingClientRect();
        btn.style.transform = "translate(" + (e.clientX - r.left - r.width / 2) * 0.2 + "px," + (e.clientY - r.top - r.height / 2) * 0.3 + "px)";
      });
      btn.addEventListener("pointerleave", function () { btn.style.transform = ""; });
    });
  }

  /* Foto profil: ganti inisial jika file tidak ada */
  function initProfilePhoto() {
    var photo = document.querySelector("img[data-fallback]");
    if (!photo) return;
    function swap() {
      var span = document.createElement("span");
      span.className = "initials";
      span.textContent = photo.dataset.fallback;
      photo.replaceWith(span);
    }
    if (photo.complete && photo.naturalWidth === 0) swap();
    else photo.addEventListener("error", swap);
  }

  /* Pop up */
  function openModal(modal) {
    modal.hidden = false;
    modal.classList.add("is-open");
    var target = modal.querySelector("a, button");
    if (target) target.focus();
  }

  function initModals() {
    document.querySelectorAll("[data-modal-open]").forEach(function (trigger) {
      trigger.addEventListener("click", function () {
        var modal = document.getElementById(trigger.dataset.modalOpen);
        if (modal) openModal(modal);
      });
    });
    var auto = document.querySelector("[data-autoopen]");
    if (auto) openModal(auto);
  }

  document.addEventListener("DOMContentLoaded", function () {
    initVideo();
    initTransitions();
    initSplitTitles();
    initScrollVar();
    initReveal();
    initTyped();
    initPointerEffects();
    initProfilePhoto();
    initProgress();
    initTopbar();
    initCursor();
    initModals();
  });
})();
