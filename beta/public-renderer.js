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

  function dayCard(pool, index, today, sessions) {
    const section = element('section', null, 'customer-day');
    const heading = element('h3', weekdays[index]);
    if (index === today) heading.append(element('span', 'Today', 'customer-today'));
    const { open, close, gapStart, gapEnd } = pool.hours[index];
    const hours = gapStart ? `${open}–${gapStart}, ${gapEnd}–${close}` : `${open}–${close}`;
    section.append(heading, element('p', 'Pool hours ' + hours, 'customer-hours'));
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

  function mount(root, initial, centreView = false) {
    root.classList.add('customer-timetable');
    let data = initial;
    let selected = null;
    let mode = null;
    let compact = root.getBoundingClientRect().width < 650;
    let lastDay;
    const render = () => {
      const focusActions = [...root.querySelectorAll('button')];
      const active = focusActions.indexOf(document.activeElement);
      const activeText = focusActions[active]?.textContent;
      const today = weekdays.indexOf(londonDay.format(new Date()));
      lastDay = today;
      const pool = data?.pools.find(item => item.id === selected) || data?.pools[0];
      selected = pool?.id;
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
      const showWeek = (mode || (compact ? 'today' : 'week')) === 'week';
      const views = element('div', null, 'customer-options');
      views.setAttribute('role', 'group');
      views.setAttribute('aria-label', 'Timetable view');
      for (const [key, label] of [['today', 'Today'], ['week', 'Full week']]) {
        views.append(toggle(label, showWeek === (key === 'week'), () => {
          mode = key;
          render();
        }));
      }
      const schedule = element('div', null, 'customer-days');
      schedule.classList.toggle('customer-week', showWeek);
      const sessionsByDay = weekdays.map(() => []);
      for (const session of pool.sessions) sessionsByDay[session.day].push(session);
      const visibleDays = showWeek ? weekdays.map((_, index) => index) : [today];
      for (const day of visibleDays) schedule.append(dayCard(pool, day, today, sessionsByDay[day]));
      content.append(title, views, schedule);
      if (pool.admissionsPolicy || pool.venueAddress) {
        const footer = element('footer', null, 'customer-footer');
        if (pool.admissionsPolicy) footer.append(element('h3', 'Admission policy'), element('p', pool.admissionsPolicy));
        if (pool.venueAddress) footer.append(element('p', pool.venueAddress));
        content.append(footer);
      }
      root.replaceChildren(header, content);
      if (active >= 0) {
        const buttons = [...root.querySelectorAll('button')];
        (buttons[active]?.textContent === activeText ? buttons[active] : buttons.find(button => button.textContent === activeText))?.focus();
      }
    };
    render();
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
