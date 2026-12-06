import { test } from 'node:test';
import assert from 'node:assert/strict';
import { googleErrorText, googleIosUrlScheme, googleSignInAvailable } from '../src/lib/googleSignIn';

const WEB = '123-web.apps.googleusercontent.com';
const IOS = '123-ios.apps.googleusercontent.com';

test('the button shows on Android only when the server and this build both have Google set up', () => {
  assert.equal(googleSignInAvailable('android', { webClientId: WEB }, true), true);
  assert.equal(googleSignInAvailable('android', { webClientId: WEB }, false), false, 'the API has it switched off');
  assert.equal(googleSignInAvailable('android', { webClientId: WEB }, undefined), false, 'an API from before Google sign-in, or /config not loaded yet');
  assert.equal(googleSignInAvailable('android', {}, true), false, 'this build has no client id');
  assert.equal(googleSignInAvailable('android', { webClientId: '' }, true), false);
});

test('iOS shows the button when it is allowed and the build has the iOS client id', () => {
  assert.equal(googleSignInAvailable('ios', { webClientId: WEB, iosClientId: IOS }, true), true, 'on by default (GOOGLE_ON_IOS)');
  assert.equal(googleSignInAvailable('ios', { webClientId: WEB, iosClientId: IOS }, true, false), false, 'switched off');
  assert.equal(googleSignInAvailable('ios', { webClientId: WEB, iosClientId: IOS }, false, true), false, 'the API has it switched off');
  assert.equal(googleSignInAvailable('ios', { webClientId: WEB, iosClientId: IOS }, true, true), true);
  assert.equal(googleSignInAvailable('ios', { webClientId: WEB }, true, true), false, 'iOS also needs its own client id');
});

test('there is no Google button on the web build', () => {
  assert.equal(googleSignInAvailable('web', { webClientId: WEB, iosClientId: IOS }, true, true), false);
});

test('the iOS URL scheme is the client id reversed into com.googleusercontent.apps.<id>', () => {
  assert.equal(googleIosUrlScheme(IOS), 'com.googleusercontent.apps.123-ios');
  assert.equal(googleIosUrlScheme(' ' + IOS + ' '), 'com.googleusercontent.apps.123-ios');
  assert.equal(googleIosUrlScheme(''), null);
  assert.equal(googleIosUrlScheme(undefined), null);
  assert.equal(googleIosUrlScheme('not-a-client-id'), null);
  assert.equal(googleIosUrlScheme('.apps.googleusercontent.com'), null);
});

test('closing the Google dialog shows no error, real failures do', () => {
  assert.equal(googleErrorText('SIGN_IN_CANCELLED'), null);
  assert.equal(googleErrorText('IN_PROGRESS'), null);
  assert.match(googleErrorText('PLAY_SERVICES_NOT_AVAILABLE') ?? '', /Play services/);
  assert.match(googleErrorText('DEVELOPER_ERROR') ?? '', /not set up/);
  assert.match(googleErrorText(undefined) ?? '', /Could not sign in with Google/);
  assert.match(googleErrorText('ONE_TAP_START_FAILED') ?? '', /Could not sign in with Google/);
});
