
# School App: firebase plugin warnings are not build errors.
foreach(firebase_target firebase_core_plugin firebase_auth_plugin cloud_firestore_plugin)
  if(TARGET ${firebase_target})
    target_compile_options(${firebase_target} PRIVATE /WX- /wd4238)
  endif()
endforeach()
