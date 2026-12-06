(function () {
  var unsubscribeApproval = null;

  function leavePortal(signOut) {
    if (unsubscribeApproval) {
      unsubscribeApproval();
      unsubscribeApproval = null;
    }
    ['portalPage', 'portalNav'].forEach(function (id) {
      var element = document.getElementById(id);
      if (element) element.style.display = 'none';
    });
    function redirect() { window.location.replace('login.html'); }
    if (signOut) firebase.auth().signOut().then(redirect, redirect);
    else redirect();
  }

  window.lodgeRequireMember = function (user) {
    if (unsubscribeApproval) {
      unsubscribeApproval();
      unsubscribeApproval = null;
    }
    if (!user) {
      leavePortal(false);
      return Promise.resolve(false);
    }
    return firebase.app().functions('us-central1').httpsCallable('getMemberAccess')({})
      .then(function (result) {
        if (firebase.auth().currentUser && firebase.auth().currentUser.uid === user.uid
            && result.data.status === 'approved') {
          var db = firebase.firestore();
          return db.doc('admins/' + user.uid).get().then(function (admin) {
            if (!firebase.auth().currentUser || firebase.auth().currentUser.uid !== user.uid) {
              leavePortal(false);
              return false;
            }
            if (!admin.exists) {
              unsubscribeApproval = db.doc('memberApprovals/' + user.uid).onSnapshot(function (snapshot) {
                if (!snapshot.exists || snapshot.data().status !== 'approved') leavePortal(true);
              }, function () { leavePortal(true); });
            }
            return true;
          });
        }
        leavePortal(false);
        return false;
      })
      .catch(function () {
        leavePortal(false);
        return false;
      });
  };
}());