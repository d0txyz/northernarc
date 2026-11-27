/* ========================================
   NORTHERN ARC: Shared JS
   ======================================== */

document.addEventListener('DOMContentLoaded', () => {

  /* ----- Header scroll ----- */
  const header = document.querySelector('.site-header');
  if (header && header.classList.contains('site-header--transparent')) {
    window.addEventListener('scroll', () => {
      header.classList.toggle('scrolled', window.scrollY > 80);
    });
  }

  /* ----- Mobile menu ----- */
  const hamburger = document.querySelector('.hamburger');
  const mobileNav = document.querySelector('.mobile-nav');
  if (hamburger && mobileNav) {
    hamburger.addEventListener('click', () => {
      mobileNav.classList.toggle('open');
    });
    mobileNav.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => mobileNav.classList.remove('open'));
    });
  }

  /* ----- Scroll reveal ----- */
  const reveals = document.querySelectorAll('.reveal');
  if (reveals.length) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('visible');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -60px 0px' });
    reveals.forEach(el => io.observe(el));
  }

  /* ----- Team bio toggles ----- */
  document.querySelectorAll('.team-read-more').forEach(btn => {
    btn.addEventListener('click', () => {
      const bio = btn.previousElementSibling;
      if (!bio) return;
      const expanded = bio.classList.toggle('expanded');
      btn.textContent = expanded ? 'Read Less' : 'Read More';
    });
  });

  /* ----- Smooth scroll for anchor links ----- */
  document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
      const id = a.getAttribute('href').slice(1);
      const target = document.getElementById(id);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  /* ----- Hero video playback rate ----- */
  const heroVid = document.querySelector('.hero-video');
  if (heroVid) heroVid.playbackRate = 0.8;
});
