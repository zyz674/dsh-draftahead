// Centralize the single external React require so esbuild invokes host require('react') exactly once.
import React from 'react'

export default React
