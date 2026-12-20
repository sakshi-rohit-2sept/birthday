(function () {
  'use strict';

  var host = document.getElementById('chapters');
  var panel;
  var content;
  var activeCleanup = function () {};
  var activeSectionId = null;
  var tabs = [];

  function node(tag, className, textValue) {
    var item = document.createElement(tag);
    if (className) item.className = className;
    if (textValue !== undefined) item.textContent = textValue;
    return item;
  }

  function add(parent, tag, className, textValue) {
    var item = node(tag, className, textValue);
    parent.appendChild(item);
    return item;
  }

  function clear(parent) {
    while (parent.firstChild) parent.removeChild(parent.firstChild);
  }

  function picture(parent, src, caption, className, loading) {
    var frame = add(parent, 'div', className || 'photo-frame');
    if (src) {
      var img = add(frame, 'img', 'chapter-photo');
      img.src = src;
      img.alt = caption || '';
      img.loading = loading || 'lazy';
      img.addEventListener('error', function () {
        img.remove();
        add(frame, 'span', 'photo-placeholder', content.ui.photoComing);
      }, { once: true });
    } else {
      add(frame, 'span', 'photo-placeholder', content.ui.photoComing);
    }
    return frame;
  }

  function photoPath(src) {
    return src || '';
  }

  function renderSectionHead(section) {
    activeCleanup();
    activeCleanup = function () {};
    clear(panel);
    panel.classList.toggle('is-calendar', section.id === 'calendar');
    var head = add(panel, 'header', 'chapter-panel-head');
    var titleWrap = add(head, 'div');
    add(titleWrap, 'span', 'section-kicker', section.number + ' / ' + section.symbol);
    var title = add(titleWrap, 'h2', '', section.title);
    title.id = 'chapter-title';
    if (section.description) add(panel, 'p', 'chapter-description', section.description);
  }

  function openSection(section, tab) {
    if (activeSectionId === section.id) return;
    activeSectionId = section.id;
    tabs.forEach(function (item) {
      var selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      item.classList.toggle('is-active', selected);
    });
    panel.setAttribute('aria-labelledby', tab.id);
    renderSectionHead(section);
    if (section.id === 'album') renderAlbum(section);
    else if (section.id === 'love') renderLove(section);
    else if (section.id === 'letter') renderLetter(section);
    else if (section.id === 'calendar') renderCalendar(section);
    else if (section.id === 'songs') renderSongs(section);
    else if (section.id === 'scratch') renderScratch(section);
    else if (section.id === 'wish') renderWish(section);
  }

  function renderAlbum(section) {
    var photos = section.photos || [];
    if (!photos.length) return add(panel, 'p', 'empty-note', content.ui.emptyGallery);
    var gallery = add(panel, 'div', 'album-grid');
    var dialog = add(panel, 'dialog', 'album-dialog');
    var close = add(dialog, 'button', 'album-dialog-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', content.ui.closePicture);
    var fullImage = add(dialog, 'img', 'album-dialog-image');
    var fullCaption = add(dialog, 'p', 'album-dialog-caption');
    fullCaption.id = 'album-dialog-caption';
    dialog.setAttribute('aria-labelledby', fullCaption.id);
    close.addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    photos.forEach(function (photo, index) {
      var card = add(gallery, 'figure', 'album-photo');
      var src = photoPath(photo.src);
      var open = add(card, 'button', 'album-open');
      open.type = 'button';
      open.disabled = !src;
      open.setAttribute('aria-label', content.ui.openPicture + ' ' + (photo.caption || String(index + 1)));
      picture(open, src, photo.caption);
      open.addEventListener('click', function () {
        fullImage.src = src;
        fullImage.alt = photo.caption || '';
        fullCaption.textContent = photo.caption || '';
        dialog.showModal();
      });
      var caption = add(card, 'figcaption');
      add(caption, 'span', 'album-count', String(index + 1).padStart(2, '0'));
      add(caption, 'strong', '', photo.caption || '');
      if (photo.location) add(caption, 'small', '', photo.location);
    });
  }

  function renderLove(section) {
    var list = add(panel, 'div', 'love-list');
    (section.notes || []).forEach(function (note, index) {
      var card = add(list, 'article', 'love-note');
      add(card, 'span', 'note-number', String(index + 1).padStart(2, '0') + ' ✦');
      add(card, 'h3', '', note.title);
      add(card, 'p', '', note.text);
    });
  }

  function renderLetter(section) {
    var envelope = add(panel, 'button', 'letter-envelope');
    envelope.type = 'button';
    envelope.setAttribute('aria-label', section.openPrompt);
    add(envelope, 'span', 'letter-seal', '♡');
    add(envelope, 'span', 'letter-open-label', section.openPrompt);
    envelope.addEventListener('click', function () {
      var paper = node('article', 'letter-paper');
      add(paper, 'p', 'letter-salutation', section.salutation);
      (section.paragraphs || []).forEach(function (paragraph) {
        add(paper, 'p', 'letter-paragraph', paragraph);
      });
      add(paper, 'p', 'letter-closing', section.closing);
      add(paper, 'p', 'letter-signature', section.signature);
      paper.tabIndex = -1;
      envelope.replaceWith(paper);
      paper.focus();
    }, { once: true });
  }

  function calendarDate(key) {
    var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    if (!parts) return null;
    var date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
    if (date.getFullYear() !== Number(parts[1]) || date.getMonth() !== Number(parts[2]) - 1 || date.getDate() !== Number(parts[3])) return null;
    return date;
  }

  function calendarKey(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function renderCalendar(section) {
    var start = calendarDate(section.startDate) || new Date(2026, 8, 2);
    var now = new Date();
    var initial = now < start ? start : now;
    var selectedKey = calendarKey(initial);
    var todayKey = calendarKey(now);
    var viewYear = initial.getFullYear();
    var viewMonth = initial.getMonth();
    var entries = Object.create(null);
    (section.days || []).forEach(function (day) {
      if (calendarDate(day.date)) entries[day.date] = day;
    });
    var monthPhotos = section.monthPhotos || [];
    var background = add(panel, 'img', 'calendar-background');
    background.alt = '';
    background.setAttribute('aria-hidden', 'true');

    var status = add(panel, 'div', 'calendar-status');
    var since = add(status, 'div', 'calendar-since');
    add(since, 'span', 'calendar-label', section.sinceLabel + ' ' + start.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }));
    var elapsed = add(since, 'strong', 'calendar-elapsed');
    var clockBox = add(status, 'div', 'calendar-clock-box');
    var todayText = add(clockBox, 'span', 'calendar-today');
    add(clockBox, 'span', 'calendar-label', section.timeLabel);
    var clock = add(clockBox, 'strong', 'calendar-clock');

    var layout = add(panel, 'div', 'calendar-layout');
    var left = add(layout, 'div', 'calendar-main');
    var toolbar = add(left, 'div', 'calendar-toolbar');
    var heading = add(toolbar, 'h3', 'calendar-month');
    var navigation = add(toolbar, 'div', 'calendar-navigation');
    var previous = add(navigation, 'button', 'calendar-nav', '‹');
    previous.type = 'button';
    previous.setAttribute('aria-label', content.ui.previous);
    var next = add(navigation, 'button', 'calendar-nav', '›');
    next.type = 'button';
    next.setAttribute('aria-label', content.ui.next);
    var weekdays = add(left, 'div', 'calendar-weekdays');
    (section.weekdays || []).forEach(function (label) { add(weekdays, 'span', '', label); });
    var grid = add(left, 'div', 'calendar-days');
    var firstDay = add(left, 'button', 'calendar-first-day', section.firstDayLabel + ' ↶');
    firstDay.type = 'button';
    var details = add(layout, 'aside', 'calendar-details');
    details.setAttribute('aria-live', 'polite');

    function selectDay(key) {
      if (selectedKey === key) return;
      selectedKey = key;
      grid.querySelectorAll('.calendar-day').forEach(function (button) {
        button.classList.toggle('is-selected', button.dataset.date === key);
      });
      renderDetails();
    }

    function renderDetails() {
      clear(details);
      var date = calendarDate(selectedKey);
      var entry = entries[selectedKey];
      add(details, 'span', 'section-kicker', section.eventsLabel);
      add(details, 'h3', 'calendar-detail-date', date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
      if (entry && entry.image) {
        picture(details, photoPath(entry.image), entry.imageCaption, 'calendar-photo', 'eager');
        if (entry.imageCaption) add(details, 'p', 'calendar-photo-caption', entry.imageCaption);
      }
      var events = entry && Array.isArray(entry.events) ? entry.events : [];
      if (events.length) {
        var list = add(details, 'ul', 'calendar-event-list');
        events.forEach(function (event) { add(list, 'li', '', event); });
      } else {
        add(details, 'p', 'calendar-empty', section.noEvents);
      }
    }

    function renderMonth() {
      heading.textContent = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      var monthIndex = (viewYear - start.getFullYear()) * 12 + viewMonth - start.getMonth();
      background.hidden = !monthPhotos.length;
      if (monthPhotos.length) background.src = photoPath(monthPhotos[monthIndex % monthPhotos.length]);
      previous.disabled = viewYear === start.getFullYear() && viewMonth === start.getMonth();
      clear(grid);
      var offset = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
      for (var blank = 0; blank < offset; blank++) add(grid, 'span', 'calendar-blank');
      var count = new Date(viewYear, viewMonth + 1, 0).getDate();
      for (var day = 1; day <= count; day++) {
        var date = new Date(viewYear, viewMonth, day);
        var key = calendarKey(date);
        var entry = entries[key];
        var button = add(grid, 'button', 'calendar-day');
        button.type = 'button';
        button.dataset.date = key;
        button.textContent = String(day);
        button.disabled = date < start;
        button.classList.toggle('has-memory', !!entry && Array.isArray(entry.events) && entry.events.length > 0);
        button.classList.toggle('is-today', key === todayKey);
        button.classList.toggle('is-selected', key === selectedKey);
        button.setAttribute('aria-label', date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
        if (entry && entry.events && entry.events.length) {
          var dot = add(button, 'span', 'calendar-memory-dot');
          dot.setAttribute('aria-hidden', 'true');
        }
        if (!button.disabled) {
          button.addEventListener('mouseenter', (function (selected) { return function () { selectDay(selected); }; })(key));
          button.addEventListener('focus', (function (selected) { return function () { selectDay(selected); }; })(key));
          button.addEventListener('click', (function (selected) { return function () { selectDay(selected); }; })(key));
        }
      }
    }

    function moveMonth(amount) {
      var target = new Date(viewYear, viewMonth + amount, 1);
      if (target < new Date(start.getFullYear(), start.getMonth(), 1)) return;
      viewYear = target.getFullYear();
      viewMonth = target.getMonth();
      selectedKey = calendarKey(viewYear === start.getFullYear() && viewMonth === start.getMonth() ? start : target);
      renderMonth();
      renderDetails();
    }

    function updateTime() {
      var current = new Date();
      var currentKey = calendarKey(current);
      if (currentKey !== todayKey) { todayKey = currentKey; renderMonth(); }
      var seconds = Math.max(0, Math.floor((current.getTime() - start.getTime()) / 1000));
      var days = Math.floor(seconds / 86400);
      var hours = Math.floor(seconds % 86400 / 3600);
      var minutes = Math.floor(seconds % 3600 / 60);
      var remaining = seconds % 60;
      elapsed.textContent = days + ' ' + section.daysLabel + ' · ' + [hours, minutes, remaining].map(function (value) { return String(value).padStart(2, '0'); }).join(':');
      todayText.textContent = section.todayLabel + ' · ' + current.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      clock.textContent = current.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    previous.addEventListener('click', function () { moveMonth(-1); });
    next.addEventListener('click', function () { moveMonth(1); });
    firstDay.addEventListener('click', function () {
      viewYear = start.getFullYear();
      viewMonth = start.getMonth();
      selectedKey = '';
      renderMonth();
      selectDay(calendarKey(start));
    });
    renderMonth();
    renderDetails();
    updateTime();
    var timer = setInterval(updateTime, 1000);
    activeCleanup = function () { clearInterval(timer); };
  }

  function youtubeLink(value) {
    try {
      var url = new URL(value);
      var hostName = url.hostname.replace(/^www\./, '');
      if (url.protocol === 'https:' && (hostName === 'youtube.com' || hostName === 'm.youtube.com' || hostName === 'youtu.be')) return url.href;
    } catch (error) {}
    return '';
  }

  function renderSongs(section) {
    var songs = section.songs || [];
    if (!songs.length) return add(panel, 'p', 'empty-note', content.ui.emptySongs);
    var list = add(panel, 'div', 'song-list');
    songs.forEach(function (song, index) {
      var url = youtubeLink(song.youtubeUrl);
      var item = add(list, url ? 'a' : 'div', 'song-row' + (url ? ' song-link' : ''));
      if (url) { item.href = url; item.target = '_blank'; item.rel = 'noopener noreferrer'; }
      add(item, 'span', 'song-number', String(index + 1).padStart(2, '0'));
      var label = add(item, 'span', 'song-label');
      add(label, 'strong', '', song.title);
      add(label, 'small', '', song.artist);
      add(item, 'span', 'song-icon', url ? '↗' : '♫');
    });
  }

  function renderScratch(section) {
    add(panel, 'p', 'chapter-instruction', content.ui.scratchInstruction);
    var surface = add(panel, 'div', 'scratch-surface');
    var reveal = add(surface, 'div', 'scratch-reveal');
    picture(reveal, photoPath(section.image), section.caption);
    add(reveal, 'p', 'scratch-caption', section.caption);
    var canvas = add(surface, 'canvas', 'scratch-cover');
    canvas.width = 600;
    canvas.height = 800;
    canvas.setAttribute('aria-label', content.ui.scratchPrompt);
    var status = add(panel, 'p', 'scratch-status');
    var reset = add(panel, 'button', 'chapter-button', content.ui.scratchReset);
    reset.type = 'button';
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var drawing = false;
    var last = null;
    var revealed = false;

    function cover() {
      revealed = false;
      canvas.hidden = false;
      status.textContent = '';
      ctx.globalCompositeOperation = 'source-over';
      var grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#2b1a33'); grad.addColorStop(1, '#111325');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255, 187, 180, .85)';
      for (var i = 0; i < 160; i++) {
        var x = (i * 137.5) % canvas.width;
        var y = (i * 89.3) % canvas.height;
        ctx.beginPath(); ctx.arc(x, y, i % 7 === 0 ? 2.5 : 1.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#ffe4dc';
      ctx.font = '600 28px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(content.ui.scratchPrompt, canvas.width / 2, canvas.height / 2);
    }

    function point(event) {
      var box = canvas.getBoundingClientRect();
      return { x: (event.clientX - box.left) * canvas.width / box.width,
        y: (event.clientY - box.top) * canvas.height / box.height };
    }
    function erase(event) {
      if (!drawing || revealed) return;
      var p = point(event);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 62;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last = p;
    }
    function check() {
      if (!drawing) return;
      drawing = false;
      var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      var cleared = 0;
      for (var i = 3; i < pixels.length; i += 64) if (pixels[i] < 50) cleared++;
      if (cleared / (pixels.length / 64) > .38) {
        revealed = true;
        canvas.hidden = true;
        status.textContent = content.ui.scratchComplete;
      }
    }
    canvas.addEventListener('pointerdown', function (event) {
      drawing = true;
      last = point(event);
      canvas.setPointerCapture(event.pointerId);
      erase(event);
    });
    canvas.addEventListener('pointermove', erase);
    canvas.addEventListener('pointerup', check);
    canvas.addEventListener('pointercancel', check);
    reset.addEventListener('click', cover);
    cover();
  }

  function renderWish(section) {
    var card = add(panel, 'div', 'wish-card');
    add(card, 'span', 'wish-star', '✦');
    add(card, 'p', 'wish-message', section.message);
    add(card, 'span', 'wish-signature', section.signature);
  }

  function render() {
    clear(host);
    var shell = add(host, 'section', 'chapters-shell');
    var intro = add(shell, 'header', 'chapters-intro');
    add(intro, 'span', 'section-kicker', content.intro.eyebrow);
    add(intro, 'h1', '', content.intro.title);
    add(intro, 'p', '', content.intro.description);
    var layout = add(shell, 'div', 'chapters-layout');
    var nav = add(layout, 'nav', 'chapter-tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', content.ui.sectionsLabel);
    panel = add(layout, 'section', 'chapter-panel');
    panel.id = 'chapter-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.tabIndex = 0;
    tabs = [];
    activeSectionId = null;
    content.sections.forEach(function (section) {
      var button = add(nav, 'button', 'chapter-tab');
      button.type = 'button';
      button.id = 'chapter-tab-' + section.id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-selected', 'false');
      button.tabIndex = -1;
      button.addEventListener('click', function () { openSection(section, button); });
      add(button, 'span', 'chapter-number', section.number);
      add(button, 'span', 'chapter-symbol', section.symbol);
      var label = add(button, 'span', 'chapter-tab-copy');
      add(label, 'strong', '', section.title);
      add(label, 'span', 'chapter-teaser', section.teaser);
      tabs.push(button);
    });
    nav.addEventListener('keydown', function (event) {
      var index = tabs.indexOf(event.target);
      if (index < 0) return;
      var next = index;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    });
    if (content.sections.length) openSection(content.sections[0], tabs[0]);
  }

  fetch('content.json', { cache: 'no-store' })
    .then(function (response) { if (!response.ok) throw new Error('content.json unavailable'); return response.json(); })
    .then(function (data) { content = data; render(); })
    .catch(function () {
      var help = location.protocol === 'file:'
        ? 'To see the extra sections, double-click Open Birthday Show.command in this folder.'
        : 'Could not load content.json. Check that the file is in the same folder as index.html.';
      var message = add(host, 'p', 'content-error', help);
      message.setAttribute('role', 'status');
    });
})();
