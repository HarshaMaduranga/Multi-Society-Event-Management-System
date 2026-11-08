const clubsDataMap = {
    "ICTS": { name: "ICTS Society", image: "icts.jpeg" },
    "Adventure": { name: "Adventure Club", image: "adventure.jpeg" },
    "IEEE": { name: "IEEE Student Branch", image: "ieee.jpeg" },
    "Gavel": { name: "Gavel Club", image: "gavel.jpeg" },
    "Leo": { name: "Leo Club", image: "leo.jpeg" },
    "CSDS": { name: "CSDS Society", image: "csds.jpeg" }
};

const crewNames = ["Project", "Logistic", "Design", "Finance", "Delegate"];

// LocalStorage database schema setup
if(!localStorage.getItem('appState_v16')) {
    let appData = {};
    Object.keys(clubsDataMap).forEach(club => {
        appData[club] = { 
            excoPassword: "", 
            events: {} 
        };
    });
    localStorage.setItem('appState_v16', JSON.stringify(appData));
}

let db = JSON.parse(localStorage.getItem('appState_v16'));
let currentContext = { club: null, event: null, crew: null, userType: null, userIndex: null, isEventHeadLoggedIn: false };

let navHistory = [{ viewId: 'view-home', name: 'Home', context: {} }];

function showModal(title, message, inputHTML = "", callback = null, showCancel = false) {
    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-message').innerText = message;
    document.getElementById('modal-input-container').innerHTML = inputHTML;
    
    const modal = document.getElementById('custom-modal');
    modal.style.display = 'flex';

    const okBtn = document.getElementById('modal-ok-btn');
    const cancelBtn = document.getElementById('modal-cancel-btn');

    cancelBtn.style.display = showCancel ? 'inline-block' : 'none';

    let newOkBtn = okBtn.cloneNode(true);
    okBtn.parentNode.replaceChild(newOkBtn, okBtn);

    let newCancelBtn = cancelBtn.cloneNode(true);
    cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);

    newOkBtn.onclick = function() {
        modal.style.display = 'none';
        if(callback) callback(true);
    };

    if(showCancel) {
        newCancelBtn.onclick = function() {
            modal.style.display = 'none';
            if(callback) callback(false);
        };
    }
}

function navigateTo(viewId, name, contextUpdate = {}, pushHistory = true) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(viewId).classList.add('active');

    const heroBanner = document.getElementById('home-hero-banner');
    if (heroBanner) {
        if (viewId === 'view-home') {
            heroBanner.style.display = 'block';
        } else {
            heroBanner.style.display = 'none';
        }
    }

    Object.assign(currentContext, contextUpdate);

    if (pushHistory) {
        navHistory.push({ viewId, name, context: { ...currentContext } });
    }

    updateBreadcrumbs();
}

function updateBreadcrumbs() {
    const trail = document.getElementById('breadcrumb-trail');
    trail.innerHTML = '';
    
    navHistory.forEach((item, index) => {
        if (index > 0) {
            let sep = document.createElement('span');
            sep.className = 'breadcrumb-separator';
            sep.innerText = ' / ';
            trail.appendChild(sep);
        }

        let span = document.createElement('span');
        span.className = index === navHistory.length - 1 ? '' : 'nav-link';
        span.innerText = item.name;
        
        if (index < navHistory.length - 1) {
            span.onclick = function() {
                jumpToHistory(index);
            };
        }
        trail.appendChild(span);
    });
}

function jumpToHistory(index) {
    navHistory = navHistory.slice(0, index + 1);
    let target = navHistory[navHistory.length - 1];
    currentContext = { ...target.context };
    
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(target.viewId).classList.add('active');

    const heroBanner = document.getElementById('home-hero-banner');
    if (heroBanner) {
        if (target.viewId === 'view-home') {
            heroBanner.style.display = 'block';
        } else {
            heroBanner.style.display = 'none';
        }
    }
    
    if (target.viewId === 'view-home') renderClubs();
    else if (target.viewId === 'view-events') selectClub(currentContext.club, false);
    else if (target.viewId === 'view-crews') selectEvent(currentContext.event, false);
    else if (target.viewId === 'view-members') selectCrew(currentContext.crew, false);
    
    updateBreadcrumbs();
}

function goBack() {
    if (navHistory.length > 1) {
        navHistory.pop();
        let prev = navHistory[navHistory.length - 1];
        currentContext = { ...prev.context };
        
        document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
        document.getElementById(prev.viewId).classList.add('active');

        const heroBanner = document.getElementById('home-hero-banner');
        if (heroBanner) {
            if (prev.viewId === 'view-home') {
                heroBanner.style.display = 'block';
            } else {
                heroBanner.style.display = 'none';
            }
        }
        
        if (prev.viewId === 'view-home') renderClubs();
        else if (prev.viewId === 'view-events') selectClub(currentContext.club, false);
        else if (prev.viewId === 'view-crews') selectEvent(currentContext.event, false);
        else if (prev.viewId === 'view-members') selectCrew(currentContext.crew, false);
        
        updateBreadcrumbs();
    }
}

function goHome() {
    navHistory = [{ viewId: 'view-home', name: 'Home', context: {} }];
    currentContext = { club: null, event: null, crew: null, userType: null, userIndex: null, isEventHeadLoggedIn: false };
    navigateTo('view-home', 'Home', {}, false);
    renderClubs();
}

function renderClubs() {
    const list = document.getElementById('club-list');
    list.innerHTML = '';
    Object.keys(clubsDataMap).forEach(clubKey => {
        let clubInfo = clubsDataMap[clubKey];
        list.innerHTML += `
            <div class="card" onclick="selectClub('${clubKey}')">
                <div class="club-card-content">
                    <img src="${clubInfo.image}" alt="${clubInfo.name}" class="club-card-img">
                    <h3>${clubInfo.name}</h3>
                </div>
            </div>`;
    });
}

function selectClub(club, push = true) {
    currentContext.club = club;
    currentContext.event = null;
    currentContext.crew = null;
    currentContext.isEventHeadLoggedIn = false;
    
    if (push) {
        navigateTo('view-events', club, { club }, true);
    }
    
    let clubInfo = clubsDataMap[club];
    document.getElementById('active-club-logo').src = clubInfo.image;
    document.getElementById('club-title').innerText = `${clubInfo.name} - Events & ExCo Dashboard`;
    renderEvents();
}

function renderEvents() {
    const list = document.getElementById('event-list');
    list.innerHTML = '';
    const events = db[currentContext.club].events;
    
    let eventKeys = Object.keys(events);
    if(eventKeys.length === 0) {
        list.innerHTML = "<p style='text-align:center; color:var(--text-light); grid-column: 1/-1;'>No events created yet. Use ExCo Login to create a project and assign the Event Head.</p>";
        return;
    }

    eventKeys.forEach(evt => {
        list.innerHTML += `<div class="card" onclick="selectEvent('${evt}')"><h3>${evt}</h3><p style="font-size:12px; color:var(--text-light); margin-top:5px;">Click to view dashboards</p></div>`;
    });
}

function openExCoLogin() {
    let clubData = db[currentContext.club];
    
    if (!clubData.excoPassword) {
        let inputHTML = `
            <label style="font-size:12px; font-weight:bold;">Set New ExCo Password for ${currentContext.club}:</label>
            <input type="password" id="modal-set-exco-pass" placeholder="Enter new password" style="margin-top:5px;">
        `;
        showModal("ExCo First-Time Setup", "Create a password for ExCo access:", inputHTML, function() {
            let newPass = document.getElementById('modal-set-exco-pass').value;
            if(!newPass) {
                showModal("Error", "Password cannot be empty!");
                return;
            }
            clubData.excoPassword = newPass;
            saveDB();
            promptCreateProject();
        }, true);
    } else {
        let inputHTML = `
            <label style="font-size:12px; font-weight:bold;">ExCo Password:</label>
            <input type="password" id="modal-exco-pass" placeholder="Enter ExCo Password" style="margin-top:5px;">
        `;
        showModal("ExCo Login", "Enter ExCo password for " + currentContext.club, inputHTML, function() {
            let pass = document.getElementById('modal-exco-pass').value;
            if(pass === clubData.excoPassword) {
                promptCreateProject();
            } else {
                showModal("Error", "Incorrect ExCo Password!");
            }
        }, true);
    }
}

function promptCreateProject() {
    let inputHTML = `
        <label style="font-size:12px; font-weight:bold;">New Project/Event Name:</label>
        <input type="text" id="modal-proj-name" placeholder="e.g. Annual Tech Symposium" style="margin-top:5px; margin-bottom:10px;">
        <label style="font-size:12px; font-weight:bold;">Event Head Username:</label>
        <input type="text" id="modal-head-user" placeholder="Username" style="margin-top:5px; margin-bottom:10px;">
        <label style="font-size:12px; font-weight:bold;">Event Head Password:</label>
        <input type="password" id="modal-head-pass" placeholder="Password" style="margin-top:5px;">
    `;
    showModal("ExCo Dashboard: Create Project", "Fill out details to schedule a new project/event:", inputHTML, function() {
        let projName = document.getElementById('modal-proj-name').value;
        let headUser = document.getElementById('modal-head-user').value;
        let headPass = document.getElementById('modal-head-pass').value;

        if(!projName || !headUser || !headPass) {
            showModal("Error", "All fields are required!");
            return;
        }

        db[currentContext.club].events[projName] = {
            eventHeadCredentials: { username: headUser, password: headPass },
            crews: {}
        };

        crewNames.forEach(c => {
            db[currentContext.club].events[projName].crews[c] = {
                head: { name: `${c} Head (Not Assigned)`, password: "", failedAttempts: 0, locked: false, tasks: [] },
                members: []
            };
        });

        saveDB();
        renderEvents();
        showModal("Success", `Project '${projName}' created successfully! Event Head can now log in.`);
    }, true);
}

function selectEvent(evt, push = true) {
    currentContext.event = evt;
    currentContext.crew = null;
    currentContext.isEventHeadLoggedIn = false;
    
    if (push) {
        navigateTo('view-crews', evt, { event: evt }, true);
    }

    document.getElementById('event-dashboard-title').innerText = `${evt} - Crews Dashboard`;
    renderCrews();
}

function renderCrews() {
    const list = document.getElementById('crew-list');
    list.innerHTML = '';
    const crewsData = db[currentContext.club].events[currentContext.event].crews;
    
    Object.keys(crewsData).forEach(crew => {
        let totalTasks = 0; let completedTasks = 0;
        let allUsers = [crewsData[crew].head, ...crewsData[crew].members];
        
        allUsers.forEach(u => {
            if (u && u.tasks) {
                u.tasks.forEach(t => {
                    totalTasks++;
                    if(t.done) completedTasks++;
                });
            }
        });
        let progress = totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100);

        list.innerHTML += `
            <div class="card" onclick="selectCrew('${crew}')">
                <h3>${crew} Crew</h3>
                <div class="progress-container">
                    <div class="progress-bar" style="width: ${progress}%"></div>
                </div>
                <span class="progress-text">Overall Progress: ${progress}%</span>
            </div>
        `;
    });
}

function selectCrew(crew, push = true) {
    currentContext.crew = crew;
    
    if (push) {
        navigateTo('view-members', `${crew} Crew`, { crew }, true);
    }

    document.getElementById('crew-title').innerText = `${crew} Crew Members & Progress`;
    
    const addBtn = document.getElementById('add-member-btn');
    if (currentContext.isEventHeadLoggedIn) {
        addBtn.style.display = 'block';
    } else {
        addBtn.style.display = 'none';
    }

    renderMembers();
}

function renderMembers() {
    const list = document.getElementById('member-list');
    list.innerHTML = '';
    const crewData = db[currentContext.club].events[currentContext.event].crews[currentContext.crew];
    
    let headProg = calculateUserProgress(crewData.head);
    let headStatusText = crewData.head.password ? "Click to Login" : "Password Not Set By Event Head Yet";
    
    list.innerHTML += `
        <div class="card" style="border-color:var(--primary-maroon)" onclick="loginCrewHead('${currentContext.crew}')">
            <h3>${crewData.head.name}</h3>
            <div class="progress-container"><div class="progress-bar" style="width: ${headProg}%"></div></div>
            <span class="progress-text">Progress: ${headProg}%</span>
            <p style="font-size:11px; margin-top:5px; color:var(--primary-maroon); font-weight:bold;">${headStatusText}</p>
        </div>`;
    
    if (crewData.members.length === 0) {
        list.innerHTML += `<p style='grid-column: 1/-1; text-align:center; color:var(--text-light);'>No members added to this crew yet.</p>`;
    } else {
        crewData.members.forEach((m, index) => {
            let mProg = calculateUserProgress(m);
            list.innerHTML += `
                <div class="card" onclick="loginUser('member', ${index})">
                    <h3>${m.name}</h3>
                    <div class="progress-container"><div class="progress-bar" style="width: ${mProg}%"></div></div>
                    <span class="progress-text">Progress: ${mProg}%</span>
                    <p style="font-size:11px; margin-top:5px; color:var(--text-light); font-weight:bold;">Click to Login</p>
                </div>`;
        });
    }
}

function calculateUserProgress(user) {
    if(!user || !user.tasks || user.tasks.length === 0) return 0;
    let done = user.tasks.filter(t => t.done).length;
    return Math.round((done / user.tasks.length) * 100);
}

function openEventHeadAssignPasswordModal() {
    if (!currentContext.isEventHeadLoggedIn) {
        showModal("Access Denied", "Only the logged-in Event Head can assign passwords.");
        return;
    }

    let crewOptionsHTML = '';
    crewNames.forEach(c => {
        crewOptionsHTML += `<option value="${c}">${c} Crew</option>`;
    });

    let inputHTML = `
        <label style="font-size:12px; font-weight:bold;">Select Crew:</label>
        <select id="modal-eh-crew" style="margin-top:5px; margin-bottom:10px;">
            ${crewOptionsHTML}
        </select>
        <label style="font-size:12px; font-weight:bold;">Select Target Type:</label>
        <select id="modal-eh-type" style="margin-top:5px; margin-bottom:10px;" onchange="toggleEventHeadFormFields()">
            <option value="head">Crew Head Password</option>
            <option value="member">Crew Member Password (Add New Member)</option>
        </select>
        <div id="eh-field-name-container">
            <label style="font-size:12px; font-weight:bold;" id="eh-label-name">Crew Head Name:</label>
            <input type="text" id="modal-eh-name" placeholder="Enter name" style="margin-top:5px; margin-bottom:10px;">
        </div>
        <label style="font-size:12px; font-weight:bold;">Assign Password:</label>
        <input type="password" id="modal-eh-pass" placeholder="Password for login" style="margin-top:5px;">
    `;

    showModal("Event Head: Assign Password", "Configure passwords for crew heads and members:", inputHTML, function() {
        let targetCrew = document.getElementById('modal-eh-crew').value;
        let type = document.getElementById('modal-eh-type').value;
        let name = document.getElementById('modal-eh-name').value;
        let pass = document.getElementById('modal-eh-pass').value;

        if(!pass) {
            showModal("Error", "Password is required!");
            return;
        }

        let crewObj = db[currentContext.club].events[currentContext.event].crews[targetCrew];

        if (type === 'head') {
            if(!name) name = "Head";
            crewObj.head.name = `${targetCrew} Head: ${name}`;
            crewObj.head.password = pass;
            crewObj.head.failedAttempts = 0;
            crewObj.head.locked = false;
        } else {
            if(!name) { showModal("Error", "Member name is required!"); return; }
            crewObj.members.push({
                name: name, password: pass, failedAttempts: 0, locked: false, tasks: []
            });
        }

        saveDB();
        showModal("Success", "Password assigned successfully for " + targetCrew + "!");
    }, true);
}

function toggleEventHeadFormFields() {
    let type = document.getElementById('modal-eh-type').value;
    let label = document.getElementById('eh-label-name');
    if (type === 'head') {
        label.innerText = "Crew Head Name:";
    } else {
        label.innerText = "Member Name:";
    }
}

function openAddMemberModal() {
    openEventHeadAssignPasswordModal();
}

function loginAsEventHead() {
    let inputHTML = `
        <label style="font-size:12px; font-weight:bold;">Username:</label>
        <input type="text" id="modal-ph-user" placeholder="Username" style="margin-top:5px; margin-bottom:10px;">
        <label style="font-size:12px; font-weight:bold;">Password:</label>
        <input type="password" id="modal-ph-pass" placeholder="Password" style="margin-top:5px;">
    `;
    showModal("Event Head Login", "Enter your credentials:", inputHTML, function() {
        let user = document.getElementById('modal-ph-user').value;
        let pass = document.getElementById('modal-ph-pass').value;
        let eventObj = db[currentContext.club].events[currentContext.event];
        
        if (!eventObj || !eventObj.eventHeadCredentials) {
            showModal("Error", "No Event Head setup found for this project.");
            return;
        }

        let creds = eventObj.eventHeadCredentials;
        
        if(user === creds.username && pass === creds.password) {
            currentContext.userType = 'project_head';
            currentContext.isEventHeadLoggedIn = true;
            navigateTo('view-tasks', 'Event Head Dashboard', { userType: 'project_head', isEventHeadLoggedIn: true }, true);
            openTaskDashboard();
        } else {
            showModal("Error", "Invalid username or password!");
        }
    }, true);
}

function loginCrewHead(crewName) {
    const crewData = db[currentContext.club].events[currentContext.event].crews[crewName];
    let userObj = crewData.head;

    if (!userObj.password) {
        showModal("Setup Required", "Password for this Crew Head has not been configured by the Event Head yet.");
        return;
    }

    if(userObj.locked) {
        showModal("Account Locked", "This account is locked due to 3 consecutive failed login attempts.");
        return;
    }

    let inputHTML = `
        <label style="font-size:12px; font-weight:bold;">Enter Crew Head Password:</label>
        <input type="password" id="modal-login-pass" placeholder="Password set by Event Head" style="margin-top:5px;">
    `;
    showModal(`Login: ${userObj.name}`, "Enter password:", inputHTML, function() {
        let pass = document.getElementById('modal-login-pass').value;
        
        if(pass === userObj.password) {
            userObj.failedAttempts = 0;
            saveDB();
            currentContext.userType = 'head';
            currentContext.crew = crewName;
            currentContext.isEventHeadLoggedIn = false;
            checkDeadlines('head', 0);
            navigateTo('view-tasks', `${crewName} Crew Head Dashboard`, { userType: 'head', crew: crewName, isEventHeadLoggedIn: false }, true);
            openTaskDashboard();
        } else {
            userObj.failedAttempts++;
            if(userObj.failedAttempts >= 3) {
                userObj.locked = true;
                showModal("Locked", "Incorrect password 3 times. Account is now locked.");
            } else {
                showModal("Error", `Incorrect password! Attempts left: ${3 - userObj.failedAttempts}`);
            }
            saveDB();
        }
    }, true);
}

function loginUser(type, index) {
    const crewData = db[currentContext.club].events[currentContext.event].crews[currentContext.crew];
    let userObj = crewData.members[index];

    if(!userObj.password) {
        showModal("Setup Required", "Password for this member has not been configured yet.");
        return;
    }

    if(userObj.locked) {
        showModal("Account Locked", "This account is locked due to 3 consecutive failed login attempts.");
        return;
    }

    let inputHTML = `
        <label style="font-size:12px; font-weight:bold;">Enter Password:</label>
        <input type="password" id="modal-login-pass" placeholder="Password set by Event Head" style="margin-top:5px;">
    `;
    showModal(`Login: ${userObj.name}`, "Enter password:", inputHTML, function() {
        let pass = document.getElementById('modal-login-pass').value;
        
        if(pass === userObj.password) {
            userObj.failedAttempts = 0;
            saveDB();
            currentContext.userType = type;
            currentContext.userIndex = index;
            currentContext.isEventHeadLoggedIn = false;
            checkDeadlines(type, index);
            navigateTo('view-tasks', `${userObj.name} Dashboard`, { userType: type, userIndex: index, isEventHeadLoggedIn: false }, true);
            openTaskDashboard();
        } else {
            userObj.failedAttempts++;
            if(userObj.failedAttempts >= 3) {
                userObj.locked = true;
                showModal("Locked", "Incorrect password 3 times. Account is now locked.");
            } else {
                showModal("Error", `Incorrect password! Attempts left: ${3 - userObj.failedAttempts}`);
            }
            saveDB();
        }
    }, true);
}

function checkDeadlines(type, index) {
    const crewData = db[currentContext.club].events[currentContext.event].crews[currentContext.crew];
    let user = type === 'head' ? crewData.head : crewData.members[index];
    if (!user || !user.tasks) return;
    let pending = user.tasks.filter(t => !t.done && t.deadline !== "");
    if(pending.length > 0) {
        showModal("Deadline Alert", `Welcome ${user.name}!\nYou have ${pending.length} pending task(s) to complete.`);
    }
}

function openTaskDashboard() {
    const assignSection = document.getElementById('assign-task-section');
    const assigneeSelect = document.getElementById('task-assignee');
    const eventHeadAssignBtn = document.getElementById('event-head-assign-pass-btn');
    assigneeSelect.innerHTML = '';
    
    if (currentContext.userType === 'project_head') {
        document.getElementById('dashboard-title').innerText = "Event Head Dashboard";
        assignSection.style.display = "flex";
        if (eventHeadAssignBtn) eventHeadAssignBtn.style.display = "block";
        
        const crews = db[currentContext.club].events[currentContext.event].crews;
        Object.keys(crews).forEach(c => {
            assigneeSelect.innerHTML += `<option value="${c}">${c} Crew Head</option>`;
        });
        renderAllTasksForProjectHead();
    } 
    else if (currentContext.userType === 'head') {
        document.getElementById('dashboard-title').innerText = `${currentContext.crew} Crew Head Dashboard`;
        assignSection.style.display = "flex";
        if (eventHeadAssignBtn) eventHeadAssignBtn.style.display = "none";
        
        const members = db[currentContext.club].events[currentContext.event].crews[currentContext.crew].members;
        if(members.length === 0) {
            assigneeSelect.innerHTML += `<option value="">No members available</option>`;
        } else {
            members.forEach((m, i) => {
                assigneeSelect.innerHTML += `<option value="${i}">${m.name}</option>`;
            });
        }
        renderUserTasks();
    } 
    else {
        document.getElementById('dashboard-title').innerText = "Member Task Dashboard";
        assignSection.style.display = "none";
        if (eventHeadAssignBtn) eventHeadAssignBtn.style.display = "none";
        renderUserTasks();
    }
}

function assignTask() {
    let desc = document.getElementById('task-desc').value;
    let deadline = document.getElementById('task-deadline').value;
    let assignee = document.getElementById('task-assignee').value;

    if(!desc) {
        showModal("Error", "Please enter a task description");
        return;
    }

    let newTask = { id: Date.now(), text: desc, deadline: deadline, done: false };

    if (currentContext.userType === 'project_head') {
        if(!assignee) { showModal("Error", "Please select a crew head"); return; }
        db[currentContext.club].events[currentContext.event].crews[assignee].head.tasks.push(newTask);
        renderAllTasksForProjectHead();
    } else if (currentContext.userType === 'head') {
        if(assignee === "") { showModal("Error", "Please select a member"); return; }
        db[currentContext.club].events[currentContext.event].crews[currentContext.crew].members[assignee].tasks.push(newTask);
        renderUserTasks();
    }

    saveDB();
    document.getElementById('task-desc').value = '';
    showModal("Success", "Task assigned successfully!");
}

function renderUserTasks() {
    const list = document.getElementById('task-list');
    list.innerHTML = '';
    const crewData = db[currentContext.club].events[currentContext.event].crews[currentContext.crew];
    let user = currentContext.userType === 'head' ? crewData.head : crewData.members[currentContext.userIndex];

    if(!user || user.tasks.length === 0) {
        list.innerHTML = "<p style='text-align:center; color:#64748b;'>No tasks assigned yet.</p>";
        return;
    }

    user.tasks.forEach((t, tIndex) => {
        list.innerHTML += `
            <li class="task-item">
                <div class="task-info">
                    <strong>${t.text}</strong>
                    ${t.deadline ? `<span class="task-deadline">Deadline: ${t.deadline}</span>` : ''}
                </div>
                <input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleTask(${tIndex})" style="width:20px; height:20px; cursor:pointer;">
            </li>
        `;
    });
}

function renderAllTasksForProjectHead() {
    const list = document.getElementById('task-list');
    list.innerHTML = '';
    const crews = db[currentContext.club].events[currentContext.event].crews;
    
    let hasTasks = false;
    Object.keys(crews).forEach(crew => {
        let headTasks = crews[crew].head.tasks;
        if(headTasks.length > 0) {
            hasTasks = true;
            list.innerHTML += `<h4 style="color:var(--primary-maroon); margin:15px 0 5px 0;">${crew} Crew Head Tasks:</h4>`;
            headTasks.forEach(t => {
                list.innerHTML += `
                    <li class="task-item">
                        <div class="task-info">
                            <strong>${t.text}</strong>
                            ${t.deadline ? `<span class="task-deadline">Deadline: ${t.deadline}</span>` : ''}
                        </div>
                        <span>${t.done ? 'Done' : 'Pending'}</span>
                    </li>`;
            });
        }
    });

    if(!hasTasks) {
        list.innerHTML = "<p style='text-align:center; color:#64748b;'>No tasks assigned to crew heads yet.</p>";
    }
}

function toggleTask(taskIndex) {
    const crewData = db[currentContext.club].events[currentContext.event].crews[currentContext.crew];
    let user = currentContext.userType === 'head' ? crewData.head : crewData.members[currentContext.userIndex];
    
    user.tasks[taskIndex].done = !user.tasks[taskIndex].done;
    saveDB();
    renderUserTasks();
}

function saveDB() {
    localStorage.setItem('appState_v16', JSON.stringify(db));
}

renderClubs();