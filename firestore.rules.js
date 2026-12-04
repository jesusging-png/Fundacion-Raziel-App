rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null;
    }

    function isAdmin() {
      return isSignedIn() &&
        exists(/databases/$(database)/documents/usuarios/$(request.auth.uid)) &&
        get(/databases/$(database)/documents/usuarios/$(request.auth.uid)).data.role == 'admin';
    }

    match /usuarios/{userId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn() && request.auth.uid == userId && request.resource.data.role == 'voluntario';
      allow update, delete: if isAdmin();
    }

    match /configuracion/{docId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /medicamentos/{medId} {
      allow read: if isSignedIn();
      allow create, delete: if isAdmin();
      allow update: if isSignedIn();
    }

    match /beneficiarios/{cedulaId} {
      allow read, create, update: if isSignedIn();
      allow delete: if isAdmin();
    }

    match /entregas/{entregaId} {
      allow read, create: if isSignedIn();
      allow update, delete: if isAdmin();
    }

    match /jornadas/{jornadaId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /cuotas/{cuotaId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }
  }
}