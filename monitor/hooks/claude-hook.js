#!/usr/bin/env node
// Compat entry: older installs call this file. Same as `node harness-hook.js claude`.
'use strict';
require('./harness-hook').runHook('claude');
