'use strict';

const TimetablePublic = (() => {
  const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const londonDay = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Europe/London' });

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function toggle(text, selected, action) {
    const button = element('button', text);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(selected));
    button.addEventListener('click', action);
    return button;
  }

  const formatDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
  const dayLabel = (pool, index) => pool.dates ? formatDate.format(new Date(pool.dates[index] + 'T12:00:00Z')) : weekdays[index];

  function dayCard(pool, index, today, sessions) {
    const section = element('section', null, 'customer-day');
    const heading = element('h3', dayLabel(pool, index));
    if (index === today) heading.append(element('span', 'Today', 'customer-today'));
    const { open, close, gapStart, gapEnd } = pool.hours[index];
    const hours = gapStart ? `${open}–${gapStart}, ${gapEnd}–${close}` : `${open}–${close}`;
    section.append(heading, element('p', pool.hours[index].closed ? 'Pool closed' : 'Pool hours ' + hours, 'customer-hours'));
    if (pool.hours[index].closures && !pool.hours[index].closed) {
      section.append(element('p', 'Closed ' + pool.hours[index].closures.map(pair => pair.join('–')).join(', '), 'customer-hours'));
    }
    if (pool.notices?.[index]) section.append(element('p', pool.notices[index], 'customer-notice'));
    if (!sessions.length && pool.hours[index].closed) return section;
    if (!sessions.length) {
      section.append(element('p', 'No sessions listed.', 'customer-empty'));
      return section;
    }
    const list = element('ul', null, 'customer-sessions');
    for (const session of sessions) {
      const row = element('li');
      if (/^#[a-f0-9]{6}$/i.test(session.colour)) row.style.setProperty('--session-colour', session.colour);
      row.append(element('span', session.start + '–' + session.end, 'customer-time'), element('strong', session.activity));
      if (session.area) row.append(element('small', session.area));
      list.append(row);
    }
    section.append(list);
    return section;
  }

  function minutes(time) {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  }

  function clockTime(value) {
    return [Math.floor(value / 60), value % 60].map(part => String(part).padStart(2, '0')).join(':');
  }

  function setPosition(node, properties) {
    for (const [key, value] of Object.entries(properties)) node.style[key] = value + '%';
    return node;
  }

  function gridView(pool, indices, today, sessionsByDay) {
    const hours = indices.map(index => pool.hours[index]);
    const step = pool.interval;
    const start = Math.floor(Math.min(...hours.map(hour => minutes(hour.open))) / step) * step;
    const end = Math.ceil(Math.max(...hours.map(hour => minutes(hour.close))) / step) * step;
    const x = time => (time - start) / (end - start) * 100;
    const scroll = element('div', null, 'customer-grid-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', 'Timetable grid, scroll horizontally to see all times');
    const grid = element('div', null, 'customer-grid');
    grid.style.minWidth = Math.max(440, 110 + (end - start) / 60 * 67) + 'px';

    function axis(label) {
      const row = element('div', null, 'customer-grid-row customer-grid-axis');
      const track = element('div', null, 'customer-grid-track');
      track.append(element('span', clockTime(start), 'customer-grid-tick start'));
      for (let time = Math.ceil((start + 30) / 60) * 60; time <= end - 30; time += 60) {
        track.append(setPosition(element('span', clockTime(time), 'customer-grid-tick'), { left: x(time) }));
      }
      track.append(element('span', clockTime(end), 'customer-grid-tick end'));
      row.append(element('span', label, 'customer-grid-corner'), track);
      return row;
    }

    grid.append(axis('Day'));
    for (const index of indices) {
      const { open, close, gapStart, gapEnd, closed, closures: extraClosures = [] } = pool.hours[index];
      const row = element('section', null, 'customer-grid-row');
      const label = element('div', null, 'customer-grid-day');
      const name = element('h3', dayLabel(pool, index));
      if (index === today) name.append(element('span', 'Today', 'customer-today'));
      label.append(name, element('small', closed ? 'Closed' : gapStart ? `${open}–${gapStart} / ${gapEnd}–${close}` : `${open}–${close}`));
      if (pool.notices?.[index]) label.append(element('small', pool.notices[index], 'customer-notice'));
      const track = element('div', null, 'customer-grid-track');
      for (let time = start + step; time < end; time += step) {
        const line = element('span', null, 'customer-grid-line');
        if (time % 60 === 0) line.classList.add('hour');
        line.setAttribute('aria-hidden', 'true');
        track.append(setPosition(line, { left: x(time) }));
      }

      const openTime = minutes(open);
      const closeTime = minutes(close);
      for (let lane = 1; lane < pool.laneCount; lane++) {
        const line = element('span', null, 'customer-grid-lane');
        line.setAttribute('aria-hidden', 'true');
        track.append(setPosition(line, { top: lane / pool.laneCount * 100, left: x(openTime), width: x(closeTime) - x(openTime) }));
      }
      const closures = closed ? [[start, end]] : [[start, openTime], [closeTime, end], ...extraClosures.map(pair => pair.map(minutes))];
      if (!closed && gapStart) closures.push([minutes(gapStart), minutes(gapEnd)]);
      for (const [left, right] of closures) {
        const from = Math.max(start, left), to = Math.min(end, right);
        if (to <= from) continue;
        const block = element('span', 'Closed', 'customer-grid-block customer-grid-closed');
        block.title = `Closed, ${clockTime(from)}–${clockTime(to)}`;
        track.append(setPosition(block, { left: x(from), width: x(to) - x(from), top: 0, height: 100 }));
      }
      for (const session of sessionsByDay[index]) {
        const from = Math.max(start, minutes(session.start));
        const to = Math.min(end, minutes(session.end));
        if (to <= from) continue;
        const [top, bottom] = session.bounds;
        const block = element('div', null, 'customer-grid-block customer-grid-session');
        const description = [session.activity, `${session.start}–${session.end}`, session.area].filter(Boolean).join(' · ');
        block.title = description;
        block.setAttribute('role', 'img');
        block.setAttribute('aria-label', description);
        block.append(element('span', session.activity, 'customer-grid-activity'));
        if (/^#[a-f0-9]{6}$/i.test(session.colour)) block.style.backgroundColor = session.colour;
        track.append(setPosition(block, { left: x(from), width: x(to) - x(from), top, height: bottom - top }));
      }
      if (!closed && !sessionsByDay[index].length) track.append(element('p', 'No sessions listed.', 'customer-grid-empty'));
      row.append(label, track);
      grid.append(row);
    }
    if (indices.length > 1) grid.append(axis('Time'));
    scroll.append(grid);
    return scroll;
  }

  function mount(root, initial, centreView = false, { print = false } = {}) {
    root.classList.add('customer-timetable');
    let data = initial;
    let selected = null;
    let mode = null;
    let format = 'grid';
    let compact = root.getBoundingClientRect().width < 650;
    let lastDay;
    const render = () => {
      const previousGrid = root.querySelector('.customer-grid-scroll');
      const previousScroll = previousGrid?.scrollLeft || 0;
      const focusActions = [...root.querySelectorAll('button')];
      const focusedElement = document.activeElement;
      const active = focusActions.indexOf(focusedElement);
      const activeText = focusActions[active]?.textContent;
      lastDay = weekdays.indexOf(londonDay.format(new Date()));
      const pool = data?.pools.find(item => item.id === selected) || data?.pools[0];
      selected = pool?.id;
      const today = pool?.dates ? pool.dates.indexOf(pool.today) : lastDay;
      const header = element('header', null, 'customer-header');
      const logo = element('img');
      logo.src = '/beta/fslt-logo.png';
      logo.alt = 'Fife Sports & Leisure Trust';
      logo.width = 150;
      header.append(logo, element('p', data?.centreName || 'Pool timetables'));
      if (!pool) {
        const message = element('p', 'No published timetable is available.', 'customer-unavailable');
        message.setAttribute('role', 'status');
        root.replaceChildren(header, message);
        return;
      }
      const heading = element(root.tagName === 'MAIN' ? 'h1' : 'h3', pool.title);
      const title = element('div', null, 'customer-title');
      title.append(heading);
      if (pool.programme) title.append(element('p', pool.programme));
      if (pool.subtitle && pool.subtitle !== data.centreName) title.append(element('p', pool.subtitle));
      const content = element('div', null, 'customer-content');
      if (centreView) {
        const pools = element('nav', null, 'customer-options customer-pools');
        pools.setAttribute('aria-label', 'Pool timetables');
        for (const item of data.pools) {
          pools.append(toggle(item.name, selected === item.id, () => {
            selected = item.id;
            render();
          }));
        }
        content.append(pools);
      }
      const showWeek = print || (mode || (compact ? 'today' : 'week')) === 'week';
      const views = element('div', null, 'customer-options');
      views.setAttribute('role', 'group');
      views.setAttribute('aria-label', 'Timetable view');
      for (const [key, label] of [['today', 'Today'], ['week', 'Full week']]) {
        views.append(toggle(label, showWeek === (key === 'week'), () => {
          mode = key;
          render();
        }));
      }
      const formats = element('div', null, 'customer-options');
      formats.setAttribute('role', 'group');
      formats.setAttribute('aria-label', 'Timetable format');
      for (const [key, label] of [['grid', 'Grid view'], ['list', 'List view']]) {
        formats.append(toggle(label, format === key, () => {
          format = key;
          render();
        }));
      }
      const controls = element('div', null, 'customer-view-controls');
      controls.append(formats, views);
      const sessionsByDay = weekdays.map(() => []);
      for (const session of pool.sessions) sessionsByDay[session.day].push(session);
      const visibleDays = showWeek || today < 0 ? weekdays.map((_, index) => index)
        .filter(index => !pool.rangeEnd || pool.dates[index] <= pool.rangeEnd) : [today];
      content.append(title);
      if (!print) content.append(controls);
      if (format === 'grid') {
        content.append(element('p', 'Scroll across to see all times.', 'customer-grid-hint'),
          gridView(pool, visibleDays, print ? -1 : today, sessionsByDay));
      } else {
        const schedule = element('div', null, 'customer-days');
        schedule.classList.toggle('customer-week', showWeek);
        for (const day of visibleDays) schedule.append(dayCard(pool, day, print ? -1 : today, sessionsByDay[day]));
        content.append(schedule);
      }
      if (pool.admissionsPolicy || pool.venueAddress) {
        const footer = element('footer', null, 'customer-footer');
        if (pool.admissionsPolicy) footer.append(element('h3', 'Admission policy'), element('p', pool.admissionsPolicy));
        if (pool.venueAddress) footer.append(element('p', pool.venueAddress));
        content.append(footer);
      }
      root.replaceChildren(header, content);
      const nextGrid = root.querySelector('.customer-grid-scroll');
      if (nextGrid) {
        nextGrid.scrollLeft = previousScroll;
        if (previousGrid === focusedElement) nextGrid.focus();
      }
      if (active >= 0) {
        const buttons = [...root.querySelectorAll('button')];
        (buttons[active]?.textContent === activeText ? buttons[active] : buttons.find(button => button.textContent === activeText))?.focus();
      }
    };
    render();
    if (print) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.contentRect.width < 650;
      if (next !== compact) {
        compact = next;
        if (!mode) render();
      }
    });
    observer.observe(root);
    return {
      update(next, changed) {
        data = next;
        if (changed || lastDay !== weekdays.indexOf(londonDay.format(new Date()))) render();
      },
      disconnect() { observer.disconnect(); },
    };
  }

  return { mount };
})();
