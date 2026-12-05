import {
  buildBlock, decorateBlock, getMetadata, loadBlock,
} from '../../scripts/aem.js';
import {
  swapIcons,
  applyTheme,
  getStoredTheme,
  storeTheme,
} from '../../scripts/scripts.js';
import { loadFragment } from '../fragment/fragment.js';

// Theme toggle constants
const THEMES = ['system', 'light', 'dark'];
const themeIconsCache = {};

const THEME_NAMES = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

const EXPERIMENTAL_TOOLTIP = 'Experimental tools should be considered early-access: they may undergo significant changes without warning and are not yet widely adopted.';

function getNextTheme(current) {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const systemResolved = prefersDark ? 'dark' : 'light';
  const opposite = prefersDark ? 'light' : 'dark';

  if (current === 'system') return opposite;
  if (current === opposite) return systemResolved;
  return 'system';
}

function getThemeLabel(current) {
  const next = getNextTheme(current);
  return `Theme: ${THEME_NAMES[current]} (click for ${THEME_NAMES[next]})`;
}

function attachTooltip(ribbon, tooltip) {
  let hideTimeout;
  const show = () => {
    clearTimeout(hideTimeout);
    tooltip.classList.add('is-visible');
    tooltip.setAttribute('aria-hidden', 'false');
  };
  const hide = () => {
    hideTimeout = setTimeout(() => {
      tooltip.classList.remove('is-visible');
      tooltip.setAttribute('aria-hidden', 'true');
    }, 100);
  };

  ribbon.addEventListener('mouseenter', show);
  ribbon.addEventListener('mouseleave', hide);
  ribbon.addEventListener('focus', show);
  ribbon.addEventListener('blur', hide);
  tooltip.addEventListener('mouseenter', show);
  tooltip.addEventListener('mouseleave', hide);
  tooltip.addEventListener('focusin', show);
  tooltip.addEventListener('focusout', hide);
}

async function isLabTool(url) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return false;
    const html = await resp.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.querySelector('meta[name="lab"][content="true"]') !== null;
  } catch {
    return false;
  }
}

async function decorateLabToolLink(link) {
  const isLab = await isLabTool(link.href);
  if (!isLab || link.querySelector('.experimental-icon')) return;
  const icon = document.createElement('span');
  icon.className = 'experimental-icon';
  icon.textContent = '🧪';
  icon.setAttribute('aria-hidden', 'true');
  link.append(icon);
}

function observeLabToolLinks(container) {
  const links = [...container.querySelectorAll('a[href]')];
  if (!('IntersectionObserver' in window)) {
    links.forEach((link) => {
      setTimeout(() => decorateLabToolLink(link), 0);
    });
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const link = entry.target;
      observer.unobserve(link);
      decorateLabToolLink(link);
    });
  }, { rootMargin: '200px' });

  links.forEach((link) => observer.observe(link));
}

function decorateExperimentalRibbon(block) {
  const ribbon = document.createElement('div');
  const tooltip = document.createElement('span');
  const tooltipText = document.createElement('span');
  const lifecycleLink = document.createElement('a');

  ribbon.className = 'experimental-ribbon';
  ribbon.textContent = 'Experimental';
  ribbon.tabIndex = 0;
  ribbon.setAttribute('aria-label', `Experimental. ${EXPERIMENTAL_TOOLTIP}`);
  ribbon.setAttribute('aria-describedby', 'experimental-tooltip');

  tooltip.id = 'experimental-tooltip';
  tooltip.className = 'experimental-tooltip';
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.setAttribute('role', 'tooltip');

  tooltipText.textContent = EXPERIMENTAL_TOOLTIP;
  lifecycleLink.href = 'https://www.aem.live/docs/lifecycle';
  lifecycleLink.textContent = 'Learn about the AEM feature lifecycle.';
  tooltip.append(tooltipText, ' ', lifecycleLink);

  attachTooltip(ribbon, tooltip);
  block.prepend(tooltip);
  block.prepend(ribbon);
}

async function fetchThemeIcon(theme) {
  if (themeIconsCache[theme]) return themeIconsCache[theme];
  try {
    const response = await fetch(`/icons/theme-${theme}.svg`);
    if (response.ok) {
      const svg = await response.text();
      themeIconsCache[theme] = svg;
      return svg;
    }
  } catch (e) {
    // Fetch failed
  }
  return '';
}

async function updateThemeButton(button, theme) {
  const svg = await fetchThemeIcon(theme);
  button.innerHTML = svg;
  button.setAttribute('aria-label', getThemeLabel(theme));
  button.setAttribute('title', getThemeLabel(theme));
}

async function initThemeToggle(button) {
  let currentTheme = getStoredTheme();
  // Preload all icons
  await Promise.all(THEMES.map((theme) => fetchThemeIcon(theme)));
  await updateThemeButton(button, currentTheme);
  button.addEventListener('click', async () => {
    currentTheme = getNextTheme(currentTheme);
    applyTheme(currentTheme);
    storeTheme(currentTheme);
    await updateThemeButton(button, currentTheme);
  });
}

function clickToggleListener(e) {
  const inNav = e.target.closest('.header-nav');
  if (!inNav) {
    const button = document.getElementById('toggle-nav');
    const sections = document.getElementById('nav-sections');
    // eslint-disable-next-line no-use-before-define
    toggleNav(button, sections);
  }
}

function keyToggleListener(e) {
  if (e.key === 'Escape') {
    const button = document.getElementById('toggle-nav');
    const sections = document.getElementById('nav-sections');
    // eslint-disable-next-line no-use-before-define
    toggleNav(button, sections);
    button.focus();
  }
}

function closeOnFocusLost(e) {
  const nav = e.currentTarget;
  if ((nav && e.relatedTarget) && !nav.contains(e.relatedTarget)) {
    const button = nav.querySelector('.toggle-nav');
    const sections = nav.querySelector('.nav-sections');
    // eslint-disable-next-line no-use-before-define
    toggleNav(button, sections);
  }
}

function toggleNav(button, sections) {
  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', !expanded);
  sections.setAttribute('aria-hidden', expanded);
  button.setAttribute('aria-label', !expanded ? 'Close navigation' : 'Open navigation');

  const nav = button.closest('#nav');
  if (!expanded) {
    document.addEventListener('click', clickToggleListener);
    window.addEventListener('keydown', keyToggleListener);
    nav.addEventListener('focusout', closeOnFocusLost);
  } else {
    document.removeEventListener('click', clickToggleListener);
    window.removeEventListener('keydown', keyToggleListener);
    nav.removeEventListener('focusout', closeOnFocusLost);
  }
}

/**
 * Loads the site-wide banner from /banner.plain.html into the header if it has content,
 * and adds the banner height to --header-height.
 * @param {Element} header The header element
 */
async function loadBanner(header) {
  try {
    const resp = await fetch('/banner.plain.html');
    if (resp.status !== 200) return;
    const content = document.createElement('main');
    content.innerHTML = await resp.text();
    if (!content.textContent.trim()) return;
    const wrapper = document.createElement('div');
    wrapper.hidden = true;
    const banner = buildBlock('banner', '');
    banner.replaceChildren(...content.childNodes);
    wrapper.append(banner);
    header.prepend(wrapper);
    decorateBlock(banner);
    await loadBlock(banner);
    // the banner block removes itself if the user dismissed it
    if (!wrapper.isConnected) return;
    wrapper.hidden = false;
    const root = document.documentElement;
    // --banner-height only positions the fixed experimental ribbon below the banner
    const updateHeaderHeight = (entries, observer) => {
      root.style.removeProperty('--header-height');
      root.style.removeProperty('--banner-height');
      if (!wrapper.isConnected) {
        observer?.disconnect();
        return;
      }
      const base = parseFloat(getComputedStyle(root).getPropertyValue('--header-height'));
      // an overlaid (fixed) banner on mobile doesn't take space in the header
      if (getComputedStyle(wrapper).position !== 'fixed') {
        root.style.setProperty('--header-height', `${base + wrapper.offsetHeight}px`);
      }
      root.style.setProperty('--banner-height', `${wrapper.offsetHeight}px`);
    };
    updateHeaderHeight();
    new ResizeObserver(updateHeaderHeight).observe(wrapper, { box: 'border-box' });
  } catch {
    // banner is optional
  }
}

/**
 * loads and decorates the header
 * @param {Element} block The header block element
 */
export default async function decorate(block) {
  loadBanner(block.parentElement);

  // load nav as fragment
  const navMeta = getMetadata('nav');
  const navPath = navMeta ? new URL(navMeta, window.location).pathname : '/nav';
  const fragment = await loadFragment(navPath);

  // decorate nav DOM
  const nav = document.createElement('section');
  nav.id = 'nav';
  nav.classList.add('header-nav');
  while (fragment.firstElementChild) nav.append(fragment.firstElementChild);

  const classes = ['title', 'sections', 'tools'];
  classes.forEach((c, i) => {
    const section = nav.children[i];
    if (section) {
      section.id = `nav-${c}`;
      section.classList.add(`nav-${c}`);
    }
  });

  // decorate title
  const title = nav.querySelector('.nav-title');
  const sections = nav.querySelector('.nav-sections');
  if (title) {
    if (sections) {
      // make button
      const button = document.createElement('button');
      button.classList.add('button', 'outline', 'toggle-nav');
      button.id = 'toggle-nav';
      button.setAttribute('aria-label', 'Open navigation');
      button.setAttribute('aria-haspopup', true);
      button.setAttribute('aria-expanded', false);
      button.setAttribute('aria-controls', 'nav-sections');
      button.textContent = title.textContent;
      title.replaceWith(button);

      const buttonIcon = document.createElement('span');
      buttonIcon.classList.add('toggle-nav-icon');
      button.append(buttonIcon);

      button.addEventListener('click', () => {
        toggleNav(button, sections);
      });

      sections.setAttribute('aria-hidden', true);
    } else if (!title.querySelector('a[href]')) {
      const content = title.querySelector('h1, h2, h3, h4, h5, h6, p');
      content.className = 'title-content';
      if (content && content.textContent) {
        const link = document.createElement('a');
        link.href = '/';
        link.innerHTML = content.innerHTML;
        content.innerHTML = link.outerHTML;
      }
    }
  }

  // decorate sections
  if (sections) {
    const wrapper = document.createElement('nav');
    const ul = sections.querySelector('ul');
    wrapper.append(ul);
    sections.prepend(wrapper);
    [...ul.children].forEach((li) => {
      const subsection = li.querySelector('ul');
      if (subsection) {
        li.className = 'subsection';
        const label = li.textContent.replace(subsection.textContent, '').trim();
        if (label) {
          const span = document.createElement('span');
          span.textContent = label;
          li.replaceChildren(span, subsection);
        }
      }
    });
    observeLabToolLinks(wrapper);
  }

  // add login button
  const tools = nav.querySelector('.nav-tools');
  if (tools) {
    const toolsList = tools.querySelector('ul');
    toolsList.classList.add('tools-list');

    toolsList.querySelectorAll('a').forEach((a) => {
      const url = new URL(a.href);
      if (url.hostname !== 'tools.aem.live' && url.hostname !== window.location.hostname) {
        a.classList.add('button', 'outline');
        a.target = '_blank';
        a.title = a.textContent;
      }

      const icon = a.querySelector('.icon');
      if (icon) {
        const label = document.createElement('span');
        label.classList.add('label');
        label.textContent = a.textContent;
        a.replaceChildren(label, icon);
      }
    });

    // add theme toggle
    const themeToggleLi = document.createElement('li');
    const themeToggle = document.createElement('button');
    themeToggle.classList.add('theme-toggle');
    themeToggle.setAttribute('type', 'button');
    themeToggleLi.append(themeToggle);
    toolsList.append(themeToggleLi);
    initThemeToggle(themeToggle);

    const loginBlock = document.createElement('div');
    loginBlock.classList.add('profile');
    loginBlock.dataset.blockName = 'profile';

    if (tools.querySelector('.icon-user')) {
      tools.querySelector('.icon-user').replaceWith(loginBlock);
    } else {
      tools.append(loginBlock);
    }
    await loadBlock(loginBlock);
  }

  const navWrapper = document.createElement('div');
  navWrapper.className = 'nav-wrapper';
  navWrapper.append(nav);
  block.replaceChildren(navWrapper);

  // add experimental ribbon for pages with lab metadata
  const isLab = getMetadata('lab') === 'true';
  if (isLab) {
    decorateExperimentalRibbon(block);
  }

  swapIcons(block);
}
