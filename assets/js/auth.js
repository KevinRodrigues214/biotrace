function getInitialsFromName(username) {
    const Namesparts = username.trim().split(/\s+/).filter(Boolean);

    if (!Namesparts.length) {
        return 'US';
    }

    if (Namesparts.length >= 2) {
        return (Namesparts[0][0] + Namesparts[Namesparts.length - 1][0]).toUpperCase();
    }

    return Namesparts[0].substring(0, 2).toUpperCase();
}

function inicializarHeader() {
    const loggedUser = (sessionStorage.getItem('logged_user') || '').trim();
    const currentPath = window.location.pathname.toLowerCase();
    const loginPath = '/pages/loginandregistration/';
    const isLoginPage =
        currentPath === loginPath.slice(0, -1) ||
        currentPath.startsWith(loginPath);
    const isPublicPage =
        currentPath === '/' ||
        currentPath === '/pages/homepage' ||
        currentPath === '/pages/homepage/' ||
        currentPath === '/pages/hologram' ||
        currentPath.startsWith('/pages/hologram/') ||
        currentPath === '/pages/nutrition' ||
        currentPath.startsWith('/pages/nutrition/') ||
        currentPath === '/pages/workout' ||
        currentPath.startsWith('/pages/workout/') ||
        isLoginPage;

    if (loggedUser && isLoginPage) {
        window.location.replace('/pages/homepage/');
        return;
    }

    if (!loggedUser) {
        if (!isPublicPage) {
            window.location.replace('/pages/loginAndRegistration/');
        }
        return;
    }

    const topbar = document.querySelector('.topbar');
    const navList = document.querySelector('.nav-list');
    const userNameElement = document.getElementById('userName');
    const userAvatarElement = document.getElementById('userAvatar');
    const userAvatarLink = document.getElementById('userAvatarLink');
    const guestAvatar = document.getElementById('guestAvatar');
    const userGreeting = document.getElementById('userGreeting');

    if (!userNameElement || !userAvatarElement || !userAvatarLink || !topbar) {
        return;
    }

    userNameElement.textContent = loggedUser;
    userNameElement.href = '/pages/profile/';
    userAvatarLink.href = '/pages/profile/';
    userAvatarLink.setAttribute('aria-label', `Open profile for ${loggedUser}`);
    if (userGreeting) {
        userGreeting.textContent = 'Welcome,';
    }

    const initials = getInitialsFromName(loggedUser);
    const avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(initials)}&background=1a1f26&color=fff&bold=true&length=2`;

    userAvatarElement.src = avatarUrl;
    userAvatarElement.alt = `Avatar de ${loggedUser}`;
    userAvatarElement.hidden = false;
    if (guestAvatar) {
        guestAvatar.hidden = true;
    }

    topbar.classList.add('header-animate-in');
    if (navList) {
        navList.classList.add('nav-animate-in');
    }

    console.log('Success! Animated and updated header with initials:', initials);
}

window.applyUserHeader = inicializarHeader;

document.addEventListener('DOMContentLoaded', inicializarHeader);
